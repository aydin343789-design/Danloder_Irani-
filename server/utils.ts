import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const TEMP_DIR = '/tmp/suno-studio';
export const FILES_DIR = path.join(TEMP_DIR, 'files');
export const UPLOADS_DIR = path.join(TEMP_DIR, 'uploads');

fs.mkdirSync(FILES_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export interface StoredFile {
  id: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  kind: 'AUDIO' | 'VIDEO';
  size: number;
  createdAt: number;
}

const fileRegistry = new Map<string, StoredFile>();

export function extractUrl(s: string): string {
  const m = s.match(/https?:\/\/[^\s]+/i);
  const v = (m ? m[0] : s).trim();
  return v.replace(/[.,)\]"']+$/g, '');
}

export function withScheme(u: string): string {
  if (/^https?:\/\//i.test(u)) return u;
  return `https://${u}`;
}

export function hostOf(u: string): string {
  try {
    return new URL(withScheme(u)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function hostMatches(host: String, domains: string[]): boolean {
  const h = host.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}

export function safeName(s: string, fallback: string): string {
  const cleaned = s
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

export function mimeFor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'mp4':
      return 'video/mp4';
    case 'mkv':
      return 'video/x-matroska';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    default:
      return 'application/octet-stream';
  }
}

export function kindFor(name: string): 'AUDIO' | 'VIDEO' {
  return mimeFor(name).startsWith('video/') ? 'VIDEO' : 'AUDIO';
}

export function registerOutputFile(sourcePath: string, fileName: string): StoredFile {
  const id = crypto.randomUUID();
  const ext = path.extname(fileName) || path.extname(sourcePath) || '.bin';
  const storedPath = path.join(FILES_DIR, `${id}${ext}`);
  try {
    fs.renameSync(sourcePath, storedPath);
  } catch {
    fs.copyFileSync(sourcePath, storedPath);
    try {
      fs.unlinkSync(sourcePath);
    } catch {
      // ignore
    }
  }
  const stat = fs.statSync(storedPath);
  const record: StoredFile = {
    id,
    filePath: storedPath,
    fileName,
    mimeType: mimeFor(fileName),
    kind: kindFor(fileName),
    size: stat.size,
    createdAt: Date.now(),
  };
  fileRegistry.set(id, record);
  cleanupOldFiles();
  return record;
}

export function getOutputFile(id: string): StoredFile | undefined {
  const entry = fileRegistry.get(id);
  if (!entry) return undefined;
  if (!fs.existsSync(entry.filePath)) {
    fileRegistry.delete(id);
    return undefined;
  }
  return entry;
}

export function cleanupOldFiles(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, entry] of fileRegistry.entries()) {
    if (entry.createdAt < cutoff) {
      fileRegistry.delete(id);
      try {
        fs.unlinkSync(entry.filePath);
      } catch {
        // ignore
      }
    }
  }
}

export function probeDurationMs(inputPath: string): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      inputPath,
    ]);
    let out = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    proc.on('error', () => resolve(0));
    proc.on('close', () => {
      const sec = parseFloat(out.trim());
      resolve(Number.isFinite(sec) && sec > 0 ? Math.round(sec * 1000) : 0);
    });
  });
}

export function runFfmpeg(
  args: string[],
  durationMs: number,
  onProgress: (p: number) => void,
  signal?: AbortSignal
): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const tail: string[] = [];
    const timeRe = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/;
    let lastP = 0;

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
        resolve('دانلود لغو شد.');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const handleChunk = (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/[\r\n]+/);
      for (const line of lines) {
        const s = line.trim();
        if (!s) continue;
        tail.push(s);
        if (tail.length > 25) tail.shift();
        const m = s.match(timeRe);
        if (m && durationMs > 0) {
          const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
          const p = Math.max(0, Math.min(0.99, (sec * 1000) / durationMs));
          if (p - lastP >= 0.01) {
            lastP = p;
            onProgress(p);
          }
        }
      }
    };

    proc.stdout.on('data', handleChunk);
    proc.stderr.on('data', handleChunk);
    proc.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      resolve(err.message || 'اجرای FFmpeg ممکن نشد.');
    });
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        resolve('دانلود لغو شد.');
      } else if (code === 0) {
        resolve(null);
      } else {
        resolve(tail[tail.length - 1] || `کد خطا ${code}`);
      }
    });
  });
}

export async function runFfmpegToMp3(
  inputPath: string,
  outputPath: string,
  kbps: number,
  durationMs: number,
  onProgress: (p: number) => void,
  signal?: AbortSignal
): Promise<string | null> {
  const args = [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-i',
    inputPath,
    '-vn',
    '-map',
    '0:a:0',
    '-map_metadata',
    '0',
    '-c:a',
    'libmp3lame',
    '-b:a',
    `${kbps}k`,
    '-id3v2_version',
    '3',
    outputPath,
  ];
  return runFfmpeg(args, durationMs, onProgress, signal);
}

export function friendlyError(raw: string): string {
  const m = raw.toLowerCase();
  const last = (raw.split('\n').filter((l) => l.trim()).pop() || raw).trim();
  const detail = `\n[${last.slice(0, 150)}]`;
  let text = 'دانلود ناموفق بود.';

  if (m.includes('sign in to confirm') || m.includes('not a bot')) {
    text =
      'یوتیوب آی‌پی سرور ابری را ربات تشخیص داد (در نسخهٔ وب، درخواست از سرور ارسال می‌شود نه گوشی شما). برای دانلود از یوتیوب در این نسخه، کوکی مرورگر را در بخش پایین وارد کنید.';
  } else if (m.includes('private video') || m.includes('video is private')) {
    text = 'این ویدیو خصوصی است و بدون ورود به حساب قابل دانلود نیست.';
  } else if (
    m.includes('login') ||
    m.includes('log in') ||
    m.includes('registered users') ||
    m.includes('cookies') ||
    m.includes('rate-limit') ||
    m.includes('restricted')
  ) {
    text = 'این محتوای فیسبوک/اینستاگرام عمومی نیست و ورود به حساب می‌خواهد (فقط ویدیوهای کاملاً عمومی بدون کوکی دانلود می‌شوند؛ یا کوکی مرورگر را وارد کنید).';
  } else if (
    m.includes('no video formats') ||
    m.includes('no video could be found') ||
    m.includes('there is no video') ||
    m.includes('no video found')
  ) {
    text = 'در این لینک ویدیویی پیدا نشد (ممکن است پست فقط عکس/متن باشد یا نیاز به ورود به حساب داشته باشد).';
  } else if (m.includes('unsupported url')) {
    text = 'این لینک پشتیبانی نمی‌شود. لینک مستقیم ویدیو یا ریل را وارد کنید.';
  } else if (
    m.includes('video unavailable') ||
    m.includes('has been removed') ||
    m.includes('not available in your country')
  ) {
    text = 'این ویدیو در دسترس نیست (حذف شده یا محدودیت منطقه‌ای دارد).';
  } else if (m.includes('429') || m.includes('too many requests')) {
    text = 'درخواست‌ها زیاد بود؛ چند دقیقه صبر کنید و دوباره امتحان کنید.';
  } else if (
    m.includes('timed out') ||
    m.includes('urlopen error') ||
    m.includes('network is unreachable') ||
    m.includes('name or service not known') ||
    m.includes('unable to download webpage') ||
    m.includes('fetch failed') ||
    m.includes('enotfound')
  ) {
    text = 'اتصال اینترنت یا دسترسی به سایت برقرار نشد (VPN را بررسی کنید).';
  } else if (m.includes('cannot parse data') || m.includes('unable to extract')) {
    text = 'ساختار سایت تغییر کرده؛ دکمهٔ به‌روزرسانی موتور (بالا) را بزنید و دوباره امتحان کنید.';
  }

  return text + detail;
}
