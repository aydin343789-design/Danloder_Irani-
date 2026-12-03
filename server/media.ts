import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import {
  hostMatches,
  hostOf,
  probeDurationMs,
  registerOutputFile,
  runFfmpegToMp3,
  safeName,
  TEMP_DIR,
  type StoredFile,
} from './utils.ts';
import { ensureYtdlp } from './ytdlp.ts';

export interface MediaInfo {
  title: string;
  uploader: string;
  durationSec: number;
  thumbnail: string;
  videoUrl?: string;
}

interface Attempt {
  clientArg: string | null;
  ejs: boolean;
}

const YOUTUBE_ATTEMPTS: Attempt[] = [
  { clientArg: null, ejs: true },
  { clientArg: 'youtube:player_client=android_vr', ejs: false },
  { clientArg: 'youtube:player_client=tv_simply', ejs: false },
  { clientArg: 'youtube:player_client=mweb', ejs: true },
  { clientArg: 'youtube:player_client=ios', ejs: false },
  { clientArg: null, ejs: false },
];

let goodAttempt: Attempt | null = null;

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

function isYoutube(url: string): boolean {
  const h = hostOf(url);
  return h.includes('youtube') || h.includes('youtu.be');
}

function isInstagram(url: string): boolean {
  return hostMatches(hostOf(url), ['instagram.com', 'instagr.am']);
}

export async function resolveRedirect(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': MOBILE_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const finalUrl = resp.url || url;
    const bad = finalUrl.includes('login') || finalUrl.includes('checkpoint');
    return resp.ok && !bad ? finalUrl : url;
  } catch {
    return url;
  } finally {
    clearTimeout(timer);
  }
}

function commonArgs(a: Attempt): string[] {
  const args = [
    '--no-playlist',
    '--no-mtime',
    '--socket-timeout',
    '25',
    '--retries',
    '5',
    '--fragment-retries',
    '5',
    '--ffmpeg-location',
    '/usr/bin/ffmpeg',
    '--js-runtimes',
    'node',
  ];
  if (a.ejs) {
    args.push('--remote-components', 'ejs:github');
  }
  if (a.clientArg) {
    args.push('--extractor-args', a.clientArg);
  }
  return args;
}

function shouldRetry(msg: string, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false;
  const m = msg.toLowerCase();
  return !(m.includes('private video') || m.includes('video is private') || m.includes('unsupported url'));
}

async function withAttempts<T>(
  url: string,
  signal: AbortSignal | undefined,
  block: (a: Attempt) => Promise<T>
): Promise<T> {
  const list: Attempt[] = isYoutube(url)
    ? goodAttempt
      ? [goodAttempt, ...YOUTUBE_ATTEMPTS.filter((a) => a !== goodAttempt)]
      : YOUTUBE_ATTEMPTS
    : [{ clientArg: null, ejs: false }];

  let lastErr: unknown = null;
  for (const a of list) {
    try {
      const r = await block(a);
      if (isYoutube(url)) goodAttempt = a;
      return r;
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      if (!shouldRetry(msg, signal)) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('خطای نامشخص');
}

function execYtdlp(
  binPath: string,
  args: string[],
  onLine?: (line: string) => void,
  signal?: AbortSignal
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn('python3', [binPath, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';

    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        reject(new Error('دانلود لغو شد.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    let lineBuf = '';
    const feedLines = (text: string) => {
      if (!onLine) return;
      lineBuf += text;
      const parts = lineBuf.split(/[\r\n]+/);
      lineBuf = parts.pop() || '';
      for (const p of parts) {
        if (p.trim()) onLine(p);
      }
    };

    proc.stdout.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stdout += s;
      feedLines(s);
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stderr += s;
      feedLines(s);
    });
    proc.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (lineBuf.trim() && onLine) onLine(lineBuf);
      if (signal?.aborted) {
        reject(new Error('دانلود لغو شد.'));
      } else if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = (stderr || stdout).trim() || `yt-dlp exited with code ${code}`;
        reject(new Error(msg));
      }
    });
  });
}

function unescapeSocialUrl(raw: string): string {
  return raw
    .replace(/\\u0025/g, '%')
    .replace(/\\u0026/g, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

async function fetchInstagramEmbedFallback(url: string): Promise<MediaInfo | null> {
  const m = url.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) return null;
  const shortcode = m[1];
  const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch(embedUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const videoMatch =
      html.match(/"video_url"\s*:\s*"([^"]+)"/) ||
      html.match(/<video[^>]+src="([^"]+)"/i);
    if (!videoMatch || !videoMatch[1]) return null;
    const videoUrl = unescapeSocialUrl(videoMatch[1]);
    const $ = cheerio.load(html);
    const thumbMatch = html.match(/"display_url"\s*:\s*"([^"]+)"/);
    const thumbnail = thumbMatch ? unescapeSocialUrl(thumbMatch[1]) : $('img.EmbeddedMediaImage').attr('src') || '';
    const caption = $('.Caption').text().trim() || 'Instagram Reel';
    const username = $('.UsernameText').text().trim() || 'Instagram';
    return {
      title: caption.slice(0, 100),
      uploader: username,
      durationSec: 0,
      thumbnail,
      videoUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchMediaInfo(url: string, signal?: AbortSignal): Promise<MediaInfo> {
  const binPath = await ensureYtdlp();
  try {
    return await withAttempts(url, signal, async (a) => {
      const args = [...commonArgs(a), '--dump-single-json', '--skip-download', url];
      const { stdout } = await execYtdlp(binPath, args, undefined, signal);
      const start = stdout.indexOf('{');
      if (start < 0) throw new Error('پاسخ اطلاعات ویدیو خالی بود (empty).');
      let json = JSON.parse(stdout.slice(start)) as Record<string, unknown>;
      if (Array.isArray(json.entries) && json.entries.length > 0 && json.entries[0] && typeof json.entries[0] === 'object') {
        json = json.entries[0] as Record<string, unknown>;
      }
      const uploader =
        (typeof json.uploader === 'string' && json.uploader) ||
        (typeof json.channel === 'string' && json.channel) ||
        (typeof json.uploader_id === 'string' && json.uploader_id) ||
        '';
      const title = (typeof json.title === 'string' && json.title) || 'video';
      const durationSec = typeof json.duration === 'number' ? Math.floor(json.duration) : 0;
      const thumbnail = typeof json.thumbnail === 'string' ? json.thumbnail : '';
      return { title, uploader, durationSec, thumbnail };
    });
  } catch (err) {
    if (isInstagram(url) && !signal?.aborted) {
      const fallback = await fetchInstagramEmbedFallback(url);
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function fetchDirectToFile(
  videoUrl: string,
  destPath: string,
  onProgress: (frac: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch(videoUrl, {
    redirect: 'follow',
    signal,
    headers: { 'User-Agent': DESKTOP_UA },
  });
  if (!resp.ok || !resp.body) {
    throw new Error(`HTTP ${resp.status} unable to download webpage`);
  }
  const total = Number(resp.headers.get('content-length') || '0');
  const out = fs.createWriteStream(destPath);
  const reader = resp.body.getReader();
  let done = 0;
  let lastPct = -1;
  try {
    while (true) {
      if (signal?.aborted) throw new Error('دانلود لغو شد.');
      const { done: fin, value } = await reader.read();
      if (fin) break;
      if (value) {
        out.write(Buffer.from(value));
        done += value.byteLength;
        if (total > 0) {
          const frac = done / total;
          const pct = Math.floor(frac * 100);
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(Math.max(0, Math.min(1, frac)));
          }
        }
      }
    }
    await new Promise<void>((res, rej) => {
      out.end(() => res());
      out.on('error', rej);
    });
  } catch (e) {
    out.destroy();
    throw e;
  }
}

const VALID_EXTS = new Set(['mp4', 'mkv', 'webm', 'mp3', 'm4a', 'mov', 'ogg', 'opus', 'aac']);

export async function downloadMedia(
  url: string,
  info: MediaInfo,
  heightLimit: number,
  audioOnly: boolean,
  onProgress: (frac: number, stage: 'downloading' | 'processing') => void,
  signal?: AbortSignal
): Promise<StoredFile> {
  if (info.videoUrl) {
    const stamp = Date.now();
    const rawVideo = path.join(TEMP_DIR, `social_${stamp}.mp4`);
    const mp3Path = path.join(TEMP_DIR, `social_${stamp}.mp3`);
    const baseName = safeName(info.title, 'download');
    try {
      await fetchDirectToFile(info.videoUrl, rawVideo, (p) => onProgress(p, 'downloading'), signal);
      if (audioOnly) {
        onProgress(-1, 'processing');
        const dur = await probeDurationMs(rawVideo);
        const err = await runFfmpegToMp3(rawVideo, mp3Path, 192, dur, () => {}, signal);
        if (err) throw new Error(err);
        return registerOutputFile(mp3Path, `${baseName}.mp3`);
      }
      return registerOutputFile(rawVideo, `${baseName}.mp4`);
    } finally {
      for (const f of [rawVideo, mp3Path]) {
        if (fs.existsSync(f)) {
          try {
            fs.unlinkSync(f);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  const binPath = await ensureYtdlp();
  const h = heightLimit > 0 ? heightLimit : 100000;

  return withAttempts(url, signal, async (a) => {
    const dir = path.join(TEMP_DIR, `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(dir, { recursive: true });
    try {
      const args = [
        ...commonArgs(a),
        '-o',
        path.join(dir, '%(title).80s.%(ext)s'),
        '-N',
        '4',
        '--newline',
      ];
      if (audioOnly) {
        args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
      } else {
        args.push(
          '-f',
          `bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/b[height<=${h}][ext=mp4]/bv*[height<=${h}]+ba/b[height<=${h}]/b`,
          '--merge-output-format',
          'mp4'
        );
      }
      args.push(url);

      let lastPct = -1;
      await execYtdlp(
        binPath,
        args,
        (line) => {
          if (
            line.includes('[Merger]') ||
            line.includes('[ExtractAudio]') ||
            line.includes('[VideoConvertor]') ||
            line.includes('[Fixup')
          ) {
            onProgress(-1, 'processing');
            return;
          }
          const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (m) {
            const pctVal = parseFloat(m[1]);
            const pctInt = Math.floor(pctVal);
            if (pctInt !== lastPct && Number.isFinite(pctVal)) {
              lastPct = pctInt;
              onProgress(Math.max(0, Math.min(1, pctVal / 100)), 'downloading');
            }
          }
        },
        signal
      );

      const files = fs
        .readdirSync(dir)
        .map((name) => path.join(dir, name))
        .filter((full) => {
          const st = fs.statSync(full);
          const ext = path.extname(full).slice(1).toLowerCase();
          return st.isFile() && st.size > 0 && VALID_EXTS.has(ext);
        })
        .sort((x, y) => fs.statSync(y).size - fs.statSync(x).size);

      if (files.length === 0) {
        throw new Error('فایل خروجی ساخته نشد (empty).');
      }

      const chosen = files[0];
      const ext = path.extname(chosen).slice(1).toLowerCase();
      const base = path.basename(chosen, path.extname(chosen));
      const finalName = `${safeName(base, safeName(info.title, 'download'))}.${ext}`;
      return registerOutputFile(chosen, finalName);
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
}
