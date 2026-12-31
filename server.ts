/// <reference types="node" />
import 'dotenv/config';
import express, {type Request, type Response, type NextFunction} from 'express';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024; // 250 MB safety cap
const MAX_DURATION_SECONDS = 2 * 60 * 60; // 2 hours cap

const TOOLS_DIR = path.resolve(os.tmpdir(), 'klipfoto-tools');
const DOWNLOADS_ROOT = path.resolve(os.tmpdir(), 'klipfoto-downloads');
const YTDLP_PATH = path.join(TOOLS_DIR, 'yt-dlp');
const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
const COOKIES_PATH = path.join(TOOLS_DIR, 'cookies.txt');

const ALLOWED_PLATFORMS: {platform: string; hosts: string[]}[] = [
  {platform: 'youtube', hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com']},
  {platform: 'instagram', hosts: ['instagram.com', 'instagr.am']},
  {platform: 'facebook', hosts: ['facebook.com', 'fb.watch', 'fb.com']},
  {platform: 'tiktok', hosts: ['tiktok.com']},
  {platform: 'twitter', hosts: ['x.com', 'twitter.com', 't.co']},
  {platform: 'threads', hosts: ['threads.net', 'threads.com']},
  {platform: 'pinterest', hosts: ['pinterest.com', 'pin.it', 'pinterest.co.id']},
  {platform: 'reddit', hosts: ['reddit.com', 'redd.it']},
  {platform: 'vimeo', hosts: ['vimeo.com']},
  {platform: 'dailymotion', hosts: ['dailymotion.com', 'dai.ly']},
  {platform: 'soundcloud', hosts: ['soundcloud.com', 'snd.sc']},
  {platform: 'twitch', hosts: ['twitch.tv']},
  {platform: 'bilibili', hosts: ['bilibili.com', 'b23.tv', 'bilibili.tv']},
  {platform: 'douyin', hosts: ['douyin.com']},
  {platform: 'streamable', hosts: ['streamable.com']},
  {platform: 'capcut', hosts: ['capcut.com']},
  {platform: 'linkedin', hosts: ['linkedin.com']},
  {platform: 'snackvideo', hosts: ['snackvideo.com', 'sck.io']},
];

const DIRECT_MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.mp3', '.m4a', '.wav', '.ogg']);
const VIDEO_QUALITIES = new Set(['best', '1080', '720', '480', '360']);
const AUDIO_BITRATES = new Set(['128', '192', '256', '320']);

const SAFE_CAPACITOR_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

// --- Security Helpers ---

function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local
    }
    if (lower.startsWith('ff')) return true; // Multicast
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

function hostMatchesDomain(hostname: string, domain: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

function detectPlatform(hostname: string): string | null {
  for (const entry of ALLOWED_PLATFORMS) {
    if (entry.hosts.some((d) => hostMatchesDomain(hostname, d))) {
      return entry.platform;
    }
  }
  return null;
}

async function assertPublicHost(hostname: string): Promise<void> {
  const cleanHost = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleanHost || cleanHost === 'localhost' || cleanHost.endsWith('.local') || cleanHost.endsWith('.internal')) {
    throw new Error('Alamat tidak diizinkan.');
  }
  if (net.isIP(cleanHost)) {
    if (isPrivateOrReservedIp(cleanHost)) {
      throw new Error('Alamat jaringan privat tidak diizinkan.');
    }
    return;
  }
  const records = await dns.lookup(cleanHost, {all: true});
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('Alamat tujuan tidak dapat diverifikasi sebagai server publik.');
  }
}

async function fetchPublicWithSafeRedirects(
  initialUrl: string,
  init: RequestInit = {},
  maxHops = 5,
): Promise<globalThis.Response> {
  let current = initialUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Skema redirect tidak diizinkan.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('Kredensial pada redirect tidak diizinkan.');
    }
    await assertPublicHost(parsed.hostname);
    const res = await fetch(current, {...init, redirect: 'manual'});
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      current = new URL(location, parsed).toString();
      continue;
    }
    return res;
  }
  throw new Error('Terlalu banyak pengalihan alamat (redirect).');
}

interface ValidatedUrl {
  url: string;
  parsed: URL;
  platform: string;
  isDirect: boolean;
}

async function validateMediaUrl(rawInput: unknown): Promise<ValidatedUrl> {
  if (typeof rawInput !== 'string') {
    throw new Error('Masukkan tautan video atau audio yang valid.');
  }
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Tautan kosong atau terlalu panjang.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Format tautan tidak valid. Pastikan diawali https://');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Hanya tautan http/https yang didukung.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Tautan dengan kredensial tidak diizinkan.');
  }

  const host = parsed.hostname.toLowerCase();
  const matchedPlatform = detectPlatform(host);
  if (matchedPlatform) {
    await assertPublicHost(host);
    return {url: parsed.toString(), parsed, platform: matchedPlatform, isDirect: false};
  }

  const ext = path.extname(parsed.pathname.toLowerCase());
  if (DIRECT_MEDIA_EXTS.has(ext)) {
    await assertPublicHost(host);
    return {url: parsed.toString(), parsed, platform: 'direct', isDirect: true};
  }

  throw new Error(
    'Platform belum didukung. Gunakan tautan YouTube, Instagram, Facebook, TikTok, X, Threads, Pinterest, Reddit, Vimeo, SoundCloud, atau tautan file MP4/MP3 langsung.',
  );
}

function sanitizeSafeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // ignore
  }
  return undefined;
}

function sanitizeFilenameBase(raw: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'klipfoto-media';
}

function toAsciiFilename(base: string, ext: string): string {
  const ascii = base
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/["\\;]/g, '')
    .trim();
  const safeBase = (ascii || 'klipfoto-media').replace(/\s+/g, '_').slice(0, 72);
  return `${safeBase}.${ext}`;
}

function buildContentDisposition(rawTitle: string, ext: string): string {
  const base = sanitizeFilenameBase(rawTitle);
  const ascii = toAsciiFilename(base, ext);
  const utf8Name = encodeURIComponent(`${base}.${ext}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8Name}`;
}

// --- Simple In-Memory Rate Limiter ---

const rateBuckets = new Map<string, number[]>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxRequests) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, list] of rateBuckets.entries()) {
    const filtered = list.filter((ts) => ts >= cutoff);
    if (filtered.length === 0) rateBuckets.delete(key);
    else rateBuckets.set(key, filtered);
  }
}, 120_000).unref();

// --- Tool Bootstrapping (yt-dlp + optional cookies) ---

let ytDlpReadyPromise: Promise<string> | null = null;

async function ensureYtDlp(): Promise<string> {
  if (ytDlpReadyPromise) return ytDlpReadyPromise;

  ytDlpReadyPromise = (async () => {
    await fsp.mkdir(TOOLS_DIR, {recursive: true});
    await fsp.mkdir(DOWNLOADS_ROOT, {recursive: true});

    const exists = fs.existsSync(YTDLP_PATH);
    if (exists) {
      const stat = await fsp.stat(YTDLP_PATH);
      if (stat.size > 100_000) return YTDLP_PATH;
    }

    const res = await fetch(YTDLP_RELEASE_URL, {redirect: 'follow'});
    if (!res.ok) {
      throw new Error('Gagal menyiapkan mesin pengunduh media di server.');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100_000) {
      throw new Error('File mesin pengunduh tidak valid.');
    }
    await fsp.writeFile(YTDLP_PATH, buf, {mode: 0o755});
    return YTDLP_PATH;
  })().catch((err) => {
    ytDlpReadyPromise = null;
    throw err;
  });

  return ytDlpReadyPromise;
}

async function getCookiesArgs(): Promise<string[]> {
  const customPath = process.env.YTDLP_COOKIES_PATH?.trim();
  if (customPath && fs.existsSync(customPath)) {
    return ['--cookies', customPath];
  }
  const b64 = process.env.YTDLP_COOKIES_BASE64?.trim();
  if (b64) {
    try {
      await fsp.mkdir(TOOLS_DIR, {recursive: true});
      const decoded = Buffer.from(b64, 'base64');
      if (decoded.length > 0 && decoded.length < 2 * 1024 * 1024) {
        await fsp.writeFile(COOKIES_PATH, decoded, {mode: 0o600});
        return ['--cookies', COOKIES_PATH];
      }
    } catch {
      // ignore invalid cookies env
    }
  }
  return [];
}

function getCobaltConfig(): {url: string; apiKey: string} | null {
  const raw = process.env.COBALT_API_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return {
      url: parsed.toString().replace(/\/+$/, ''),
      apiKey: process.env.COBALT_API_KEY?.trim() || '',
    };
  } catch {
    return null;
  }
}

async function cleanupOldDownloads(): Promise<void> {
  try {
    if (!fs.existsSync(DOWNLOADS_ROOT)) return;
    const entries = await fsp.readdir(DOWNLOADS_ROOT, {withFileTypes: true});
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const full = path.resolve(DOWNLOADS_ROOT, ent.name);
      if (!full.startsWith(DOWNLOADS_ROOT + path.sep)) continue;
      const st = await fsp.stat(full).catch(() => null);
      if (st && st.mtimeMs < cutoff) {
        await fsp.rm(full, {recursive: true, force: true}).catch(() => {});
      }
    }
  } catch {
    // ignore sweep error
  }
}

setInterval(() => {
  cleanupOldDownloads().catch(() => {});
}, 5 * 60 * 1000).unref();

// --- oEmbed Fallback (gives real title, channel, and thumbnail even when cloud IP hits bot check) ---

async function fetchOEmbedPreview(
  platform: string,
  targetUrl: string,
): Promise<{title?: string; author?: string; thumbnail?: string} | null> {
  let endpoint: string | null = null;
  const encoded = encodeURIComponent(targetUrl);
  if (platform === 'youtube') {
    endpoint = `https://www.youtube.com/oembed?url=${encoded}&format=json`;
  } else if (platform === 'vimeo') {
    endpoint = `https://vimeo.com/api/oembed.json?url=${encoded}`;
  } else if (platform === 'soundcloud') {
    endpoint = `https://soundcloud.com/oembed?url=${encoded}&format=json`;
  } else if (platform === 'tiktok') {
    endpoint = `https://www.tiktok.com/oembed?url=${encoded}`;
  }
  if (!endpoint) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: {Accept: 'application/json'},
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return {
      title: typeof data.title === 'string' ? data.title.slice(0, 180) : undefined,
      author: typeof data.author_name === 'string' ? data.author_name.slice(0, 120) : undefined,
      thumbnail: sanitizeSafeUrl(data.thumbnail_url),
    };
  } catch {
    return null;
  }
}

function classifyYtDlpError(rawErr: string): {
  reason: 'bot_check' | 'login_required' | 'private' | 'unavailable' | 'geo_blocked' | 'too_large' | 'unknown';
  message: string;
} {
  const lower = rawErr.toLowerCase();
  if (lower.includes('sign in to confirm') || lower.includes('not a bot')) {
    return {
      reason: 'bot_check',
      message:
        'YouTube meminta verifikasi bot pada alamat server cloud ini. Pratinjau tetap tersedia — Anda bisa mengunduh lewat layanan eksternal di bawah atau menghubungkan COBALT_API_URL / cookies server.',
    };
  }
  if (lower.includes('login required') || lower.includes('cookies') || lower.includes('sign in')) {
    return {
      reason: 'login_required',
      message:
        'Konten ini meminta login di platform asalnya (misalnya akun Instagram/Facebook terbatas). Pastikan tautan bersifat publik atau gunakan opsi tautan eksternal.',
    };
  }
  if (lower.includes('private video') || lower.includes('is private')) {
    return {
      reason: 'private',
      message: 'Video bersifat privat dan tidak dapat diunduh.',
    };
  }
  if (lower.includes('geo') || lower.includes('not available in your country')) {
    return {
      reason: 'geo_blocked',
      message: 'Konten dibatasi wilayah di lokasi server saat ini.',
    };
  }
  if (lower.includes('file is larger than max-filesize')) {
    return {
      reason: 'too_large',
      message: 'Ukuran file melebihi batas 250 MB. Coba pilih kualitas lebih rendah (720p atau 480p) atau format MP3.',
    };
  }
  if (lower.includes('unavailable') || lower.includes('not found') || lower.includes('404')) {
    return {
      reason: 'unavailable',
      message: 'Video tidak ditemukan atau sudah dihapus.',
    };
  }
  return {
    reason: 'unknown',
    message: 'Tidak dapat memproses tautan ini saat ini. Pastikan tautan publik dan coba lagi.',
  };
}

// --- Express Server Setup ---

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({limit: '32kb'}));

// Safe CORS restricted to same-origin, configured APP_URL, and Capacitor Android/iOS origins
app.use('/api/downloader', (req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const appUrlOrigin = (() => {
    try {
      return process.env.APP_URL ? new URL(process.env.APP_URL).origin : '';
    } catch {
      return '';
    }
  })();

  let allowed = false;
  if (origin) {
    if (SAFE_CAPACITOR_ORIGINS.has(origin) || (appUrlOrigin && origin === appUrlOrigin)) {
      allowed = true;
    } else if (hostHeader) {
      try {
        const originHost = new URL(origin).host;
        if (originHost === String(hostHeader).split(',')[0].trim()) {
          allowed = true;
        }
      } catch {
        allowed = false;
      }
    }
  }

  if (allowed && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, X-Media-Title, X-Media-Engine');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Health / capability probe
app.get('/api/downloader/status', async (_req: Request, res: Response) => {
  const cobalt = getCobaltConfig();
  const hasCookies = Boolean(
    (process.env.YTDLP_COOKIES_PATH && fs.existsSync(process.env.YTDLP_COOKIES_PATH)) ||
      process.env.YTDLP_COOKIES_BASE64?.trim(),
  );
  res.json({
    ok: true,
    engine: cobalt ? 'cobalt+ytdlp' : 'ytdlp',
    cobaltConfigured: Boolean(cobalt),
    cookiesConfigured: hasCookies,
    maxSizeMB: 250,
    platforms: ALLOWED_PLATFORMS.map((p) => p.platform),
  });
});

// Inspect URL metadata
app.post('/api/downloader/info', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`info:${ip}`, 20, 60_000)) {
    res.status(429).json({error: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.'});
    return;
  }

  let target: ValidatedUrl;
  try {
    target = await validateMediaUrl(req.body?.url);
  } catch (err) {
    res.status(400).json({error: err instanceof Error ? err.message : 'Tautan tidak valid.'});
    return;
  }

  const cobalt = getCobaltConfig();

  // Direct MP4/WebM/MP3 link inspection
  if (target.isDirect) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const headRes = await fetchPublicWithSafeRedirects(target.url, {
        method: 'HEAD',
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      const len = Number(headRes.headers.get('content-length') || '0') || undefined;
      const ext = path.extname(target.parsed.pathname).replace('.', '').toLowerCase() || 'mp4';
      const baseName = decodeURIComponent(path.basename(target.parsed.pathname, `.${ext}`)) || 'media-link';
      res.json({
        url: target.url,
        platform: 'direct',
        isDirect: true,
        title: baseName.slice(0, 140),
        author: target.parsed.hostname,
        directExt: ext,
        fileSize: len,
        qualities: ['best'],
        audioOnly: ['mp3', 'm4a', 'wav', 'ogg'].includes(ext),
        downloadReady: true,
        engine: 'direct',
      });
      return;
    } catch {
      res.json({
        url: target.url,
        platform: 'direct',
        isDirect: true,
        title: path.basename(target.parsed.pathname) || 'media-link',
        author: target.parsed.hostname,
        qualities: ['best'],
        audioOnly: false,
        downloadReady: true,
        engine: 'direct',
      });
      return;
    }
  }

  // Run yt-dlp metadata extraction
  try {
    const ytDlp = await ensureYtDlp();
    const cookiesArgs = await getCookiesArgs();
    const args = [
      '--no-warnings',
      '--no-playlist',
      '--skip-download',
      '--dump-single-json',
      '--socket-timeout',
      '15',
      ...cookiesArgs,
      '--',
      target.url,
    ];
    const {stdout} = await execFileAsync('python3', [ytDlp, ...args], {
      timeout: 30_000,
      maxBuffer: 12 * 1024 * 1024,
      windowsHide: true,
    });

    const data = JSON.parse(stdout) as {
      title?: string;
      uploader?: string;
      channel?: string;
      duration?: number;
      thumbnail?: string;
      extractor_key?: string;
      formats?: {height?: number; vcodec?: string; acodec?: string; filesize?: number; filesize_approx?: number}[];
    };

    const availableHeights = new Set<string>();
    let hasVideo = false;
    for (const fmt of data.formats || []) {
      if (fmt.vcodec && fmt.vcodec !== 'none') {
        hasVideo = true;
        if (typeof fmt.height === 'number') {
          if (fmt.height >= 1000) availableHeights.add('1080');
          if (fmt.height >= 700) availableHeights.add('720');
          if (fmt.height >= 450) availableHeights.add('480');
          if (fmt.height >= 300) availableHeights.add('360');
        }
      }
    }

    const qualities = ['best', ...['1080', '720', '480', '360'].filter((q) => availableHeights.has(q))];

    res.json({
      url: target.url,
      platform: target.platform,
      isDirect: false,
      title: (data.title || 'Media Tanpa Judul').slice(0, 180),
      author: (data.uploader || data.channel || '').slice(0, 120) || undefined,
      duration: typeof data.duration === 'number' && Number.isFinite(data.duration) ? data.duration : undefined,
      thumbnail: sanitizeSafeUrl(data.thumbnail),
      qualities,
      audioOnly: !hasVideo,
      downloadReady: true,
      engine: 'ytdlp',
    });
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err
        ? String((err as {stderr?: unknown}).stderr || '')
        : err instanceof Error
          ? err.message
          : '';
    const classified = classifyYtDlpError(stderr);
    const oembed = await fetchOEmbedPreview(target.platform, target.url);

    // If an external Cobalt API server is configured, we can still download!
    if (cobalt) {
      res.json({
        url: target.url,
        platform: target.platform,
        isDirect: false,
        title: oembed?.title || `Media ${target.platform.toUpperCase()}`,
        author: oembed?.author,
        thumbnail: oembed?.thumbnail,
        qualities: ['best', '1080', '720', '480', '360'],
        audioOnly: target.platform === 'soundcloud',
        downloadReady: true,
        engine: 'cobalt',
      });
      return;
    }

    res.json({
      url: target.url,
      platform: target.platform,
      isDirect: false,
      title: oembed?.title || `Media ${target.platform.toUpperCase()}`,
      author: oembed?.author,
      thumbnail: oembed?.thumbnail,
      qualities: ['best', '1080', '720', '480', '360'],
      audioOnly: target.platform === 'soundcloud',
      downloadReady: false,
      engine: 'ytdlp',
      reason: classified.reason,
      warning: classified.message,
    });
  }
});

interface DownloadTicket {
  target: ValidatedUrl;
  format: 'mp4' | 'mp3' | 'webm';
  quality: string;
  titleHint: string;
  expiresAt: number;
}

const downloadTickets = new Map<string, DownloadTicket>();
const TICKET_TTL_MS = 3 * 60 * 1000;
const MAX_ACTIVE_TICKETS = 200;

setInterval(() => {
  const now = Date.now();
  for (const [token, ticket] of downloadTickets.entries()) {
    if (ticket.expiresAt <= now) {
      downloadTickets.delete(token);
    }
  }
}, 60_000).unref();

function normalizeDownloadParams(body: Record<string, unknown> | undefined) {
  const rawFormat = typeof body?.format === 'string' ? body.format.toLowerCase() : 'mp4';
  const format: 'mp4' | 'mp3' | 'webm' =
    rawFormat === 'mp3' ? 'mp3' : rawFormat === 'webm' ? 'webm' : 'mp4';
  const rawQuality = typeof body?.quality === 'string' ? body.quality : '720';
  const quality = format === 'mp3'
    ? (AUDIO_BITRATES.has(rawQuality) ? rawQuality : '192')
    : (VIDEO_QUALITIES.has(rawQuality) ? rawQuality : '720');
  const titleHint = typeof body?.title === 'string' ? body.title.slice(0, 180) : '';
  return {format, quality, titleHint};
}

async function executeMediaDownloadStream(
  req: Request,
  res: Response,
  target: ValidatedUrl,
  format: 'mp4' | 'mp3' | 'webm',
  quality: string,
  titleHint: string,
): Promise<void> {
  // 1) Direct public media URL proxy (with optional ffmpeg MP3 extraction)
  if (target.isDirect) {
    const jobDir = path.resolve(DOWNLOADS_ROOT, crypto.randomUUID());
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90_000);
      const upstream = await fetchPublicWithSafeRedirects(target.url, {
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (!upstream.ok || !upstream.body) {
        res.status(502).json({error: 'Gagal mengambil file dari tautan langsung.'});
        return;
      }

      const contentLen = Number(upstream.headers.get('content-length') || '0');
      if (contentLen > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({error: 'Ukuran file melebihi batas 250 MB.'});
        return;
      }

      const srcExt = path.extname(target.parsed.pathname).replace('.', '').toLowerCase() || 'mp4';
      const baseTitle = titleHint || decodeURIComponent(path.basename(target.parsed.pathname, `.${srcExt}`)) || 'klipfoto-media';

      // Fast direct stream when format matches or not extracting MP3
      if (format !== 'mp3' || srcExt === 'mp3') {
        const mime = upstream.headers.get('content-type') || (format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Disposition', buildContentDisposition(baseTitle, srcExt));
        res.setHeader('X-Media-Title', encodeURIComponent(sanitizeFilenameBase(baseTitle)));
        res.setHeader('X-Media-Engine', 'direct');
        if (contentLen > 0) res.setHeader('Content-Length', String(contentLen));

        const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
        await pipeline(nodeStream, res);
        return;
      }

      // Convert direct video/audio link to MP3 via ffmpeg
      if (!jobDir.startsWith(DOWNLOADS_ROOT + path.sep)) {
        throw new Error('Invalid download path.');
      }
      await fsp.mkdir(jobDir, {recursive: true});
      const inputPath = path.join(jobDir, `input.${srcExt}`);
      const outputPath = path.join(jobDir, 'output.mp3');
      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      await pipeline(nodeStream, fs.createWriteStream(inputPath));

      await execFileAsync('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-vn',
        '-ab', `${quality}k`,
        '-ar', '44100',
        outputPath,
      ], {timeout: 120_000});

      const stat = await fsp.stat(outputPath);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', buildContentDisposition(baseTitle, 'mp3'));
      res.setHeader('X-Media-Title', encodeURIComponent(sanitizeFilenameBase(baseTitle)));
      res.setHeader('X-Media-Engine', 'direct+ffmpeg');
      await pipeline(fs.createReadStream(outputPath), res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({error: 'Gagal mengunduh file dari tautan langsung.'});
      }
    } finally {
      await fsp.rm(jobDir, {recursive: true, force: true}).catch(() => {});
    }
    return;
  }

  // 2) Try Cobalt API first if configured by owner via server env
  const cobalt = getCobaltConfig();
  if (cobalt) {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (cobalt.apiKey) {
        headers.Authorization = `Api-Key ${cobalt.apiKey}`;
      }
      const cobaltBody = {
        url: target.url,
        videoQuality: quality === 'best' ? 'max' : quality,
        audioFormat: 'mp3',
        downloadMode: format === 'mp3' ? 'audio' : 'auto',
      };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);
      const cobaltRes = await fetch(`${cobalt.url}/`, {
        method: 'POST',
        headers,
        body: JSON.stringify(cobaltBody),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (cobaltRes.ok) {
        const payload = (await cobaltRes.json()) as {
          status?: string;
          url?: string;
          filename?: string;
        };
        const dlUrl = sanitizeSafeUrl(payload.url);
        if ((payload.status === 'tunnel' || payload.status === 'redirect') && dlUrl) {
          const parsedDl = new URL(dlUrl);
          await assertPublicHost(parsedDl.hostname);
          const streamRes = await fetchPublicWithSafeRedirects(dlUrl);
          if (streamRes.ok && streamRes.body) {
            const ext = format === 'mp3' ? 'mp3' : 'mp4';
            const mime = format === 'mp3' ? 'audio/mpeg' : 'video/mp4';
            const rawName = payload.filename
              ? path.basename(payload.filename, path.extname(payload.filename))
              : titleHint || `klipfoto-${target.platform}`;
            res.setHeader('Content-Type', streamRes.headers.get('content-type') || mime);
            res.setHeader('Content-Disposition', buildContentDisposition(rawName, ext));
            res.setHeader('X-Media-Title', encodeURIComponent(sanitizeFilenameBase(rawName)));
            res.setHeader('X-Media-Engine', 'cobalt');
            const cl = Number(streamRes.headers.get('content-length') || '0');
            if (cl > 0 && cl <= MAX_DOWNLOAD_BYTES) {
              res.setHeader('Content-Length', String(cl));
            }
            const nodeStream = Readable.fromWeb(streamRes.body as unknown as import('node:stream/web').ReadableStream);
            await pipeline(nodeStream, res);
            return;
          }
        }
      }
    } catch {
      // Fall through to yt-dlp engine cleanly
    }
  }

  // 3) Native server yt-dlp + ffmpeg download inside isolated temp dir
  const jobDir = path.resolve(DOWNLOADS_ROOT, crypto.randomUUID());
  if (!jobDir.startsWith(DOWNLOADS_ROOT + path.sep)) {
    res.status(500).json({error: 'Kesalahan direktori unduhan.'});
    return;
  }

  let child: ReturnType<typeof spawn> | null = null;
  req.on('close', () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
    }
  });

  try {
    await fsp.mkdir(jobDir, {recursive: true});
    const ytDlp = await ensureYtDlp();
    const cookiesArgs = await getCookiesArgs();

    const outputTemplate = path.join(jobDir, 'media.%(ext)s');
    const args: string[] = [
      '--no-warnings',
      '--no-playlist',
      '--max-filesize',
      '250m',
      '--match-filter',
      `duration <= ${MAX_DURATION_SECONDS} | !duration`,
      '--socket-timeout',
      '20',
      '--retries',
      '2',
      '-o',
      outputTemplate,
      ...cookiesArgs,
    ];

    if (format === 'mp3') {
      args.push(
        '-f', 'bestaudio/best',
        '-x',
        '--audio-format', 'mp3',
        '--audio-quality', `${quality}K`,
      );
    } else if (format === 'webm') {
      const h = quality === 'best' ? '' : `[height<=${quality}]`;
      args.push(
        '-f', `bestvideo[ext=webm]${h}+bestaudio[ext=webm]/best[ext=webm]${h}/best${h}`,
        '--merge-output-format', 'webm',
      );
    } else {
      const h = quality === 'best' ? '' : `[height<=${quality}]`;
      args.push(
        '-f', `bestvideo[ext=mp4]${h}+bestaudio[ext=m4a]/bestvideo${h}+bestaudio/best[ext=mp4]${h}/best${h}`,
        '--merge-output-format', 'mp4',
      );
    }

    args.push('--', target.url);

    const stderrChunks: string[] = [];
    await new Promise<void>((resolve, reject) => {
      child = spawn('python3', [ytDlp, ...args], {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });

      const killTimer = setTimeout(() => {
        if (child && !child.killed) child.kill('SIGKILL');
        reject(new Error('Waktu unduh habis. Coba pilih kualitas lebih rendah.'));
      }, 4 * 60 * 1000);

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrChunks.length < 30) stderrChunks.push(chunk.toString('utf8'));
      });
      child.on('error', (err) => {
        clearTimeout(killTimer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(killTimer);
        if (code === 0) resolve();
        else reject(new Error(stderrChunks.join(' ').trim() || `Exit code ${code}`));
      });
    });

    const files = await fsp.readdir(jobDir);
    const preferred = files.find((f) => f.endsWith(`.${format}`));
    const chosen = preferred || files.find((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (!chosen) {
      throw new Error('File hasil unduhan tidak ditemukan.');
    }

    const filePath = path.resolve(jobDir, chosen);
    if (!filePath.startsWith(jobDir + path.sep)) {
      throw new Error('Akses file tidak valid.');
    }

    const stat = await fsp.stat(filePath);
    if (stat.size === 0 || stat.size > MAX_DOWNLOAD_BYTES) {
      throw new Error('Ukuran file tidak memenuhi batas (maks 250 MB).');
    }

    const actualExt = path.extname(chosen).replace('.', '').toLowerCase() || format;
    const mime =
      actualExt === 'mp3'
        ? 'audio/mpeg'
        : actualExt === 'm4a'
          ? 'audio/mp4'
          : actualExt === 'webm'
            ? 'video/webm'
            : actualExt === 'ogg'
              ? 'audio/ogg'
              : 'video/mp4';

    const finalTitle = titleHint || `klipfoto-${target.platform}`;
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', buildContentDisposition(finalTitle, actualExt));
    res.setHeader('X-Media-Title', encodeURIComponent(sanitizeFilenameBase(finalTitle)));
    res.setHeader('X-Media-Engine', 'ytdlp');

    await pipeline(fs.createReadStream(filePath), res);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const classified = classifyYtDlpError(rawMsg);
    if (!res.headersSent) {
      const status = classified.reason === 'too_large' ? 413 : 422;
      res.status(status).json({
        error: classified.message,
        reason: classified.reason,
      });
    }
  } finally {
    await fsp.rm(jobDir, {recursive: true, force: true}).catch(() => {});
  }
}

// Create short-lived single-use ticket for direct OS/browser DownloadManager downloads
app.post('/api/downloader/ticket', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`ticket:${ip}`, 15, 60_000)) {
    res.status(429).json({error: 'Terlalu banyak permintaan. Coba lagi sebentar.'});
    return;
  }

  let target: ValidatedUrl;
  try {
    target = await validateMediaUrl(req.body?.url);
  } catch (err) {
    res.status(400).json({error: err instanceof Error ? err.message : 'Tautan tidak valid.'});
    return;
  }

  if (downloadTickets.size >= MAX_ACTIVE_TICKETS) {
    const oldestKey = downloadTickets.keys().next().value;
    if (oldestKey) downloadTickets.delete(oldestKey);
  }

  const {format, quality, titleHint} = normalizeDownloadParams(req.body as Record<string, unknown>);
  const token = crypto.randomBytes(24).toString('base64url');
  downloadTickets.set(token, {
    target,
    format,
    quality,
    titleHint,
    expiresAt: Date.now() + TICKET_TTL_MS,
  });

  res.json({
    token,
    path: `/api/downloader/stream/${token}`,
    expiresIn: Math.floor(TICKET_TTL_MS / 1000),
  });
});

// Direct GET download stream using single-use ticket (lets Android Chrome / OS DownloadManager save directly)
app.get('/api/downloader/stream/:token', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`dl:${ip}`, 8, 60_000)) {
    res.status(429).json({error: 'Terlalu banyak unduhan dalam waktu singkat. Coba lagi sebentar.'});
    return;
  }

  const token = typeof req.params.token === 'string' ? req.params.token : '';
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) {
    res.status(400).json({error: 'Tiket unduhan tidak valid.'});
    return;
  }

  const ticket = downloadTickets.get(token);
  downloadTickets.delete(token);
  if (!ticket || ticket.expiresAt <= Date.now()) {
    res.status(410).json({error: 'Tiket unduhan sudah kedaluwarsa. Silakan ulangi.'});
    return;
  }

  await executeMediaDownloadStream(
    req,
    res,
    ticket.target,
    ticket.format,
    ticket.quality,
    ticket.titleHint,
  );
});

// Download video or audio stream
app.post('/api/downloader/download', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`dl:${ip}`, 8, 60_000)) {
    res.status(429).json({error: 'Terlalu banyak unduhan dalam waktu singkat. Coba lagi sebentar.'});
    return;
  }

  let target: ValidatedUrl;
  try {
    target = await validateMediaUrl(req.body?.url);
  } catch (err) {
    res.status(400).json({error: err instanceof Error ? err.message : 'Tautan tidak valid.'});
    return;
  }

  const {format, quality, titleHint} = normalizeDownloadParams(req.body as Record<string, unknown>);
  await executeMediaDownloadStream(req, res, target, format, quality, titleHint);
});

// Return JSON 404 for unknown API routes in both dev and prod
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({error: 'Endpoint tidak ditemukan.'});
});

// Mount Vite middleware in dev or serve static dist/ in production
async function startServer() {
  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false, ws: false},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, {maxAge: '1h'}));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({error: 'Endpoint tidak ditemukan.'});
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KlipFoto server listening on http://localhost:${PORT}`);
    // Warm up yt-dlp in background (non-blocking)
    ensureYtDlp().catch(() => {});
  });
}

startServer().catch((err) => {
  console.error('Failed to start KlipFoto server:', err);
  process.exit(1);
});
