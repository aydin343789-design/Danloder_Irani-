import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TEMP_DIR } from './utils.ts';

export const YTDLP_PATH = path.join(TEMP_DIR, 'yt-dlp');
const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/yt-dlp';

let initPromise: Promise<string> | null = null;

async function downloadLatestYtdlp(): Promise<string> {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  const tmpPath = `${YTDLP_PATH}.tmp.${Date.now()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const resp = await fetch(YTDLP_RELEASE_URL, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'SunoStudio/3.0.1' },
    });
    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status} while downloading yt-dlp`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength < 100_000) {
      throw new Error('Downloaded yt-dlp binary is unexpectedly small');
    }
    fs.writeFileSync(tmpPath, buf, { mode: 0o755 });
    fs.chmodSync(tmpPath, 0o755);
    fs.renameSync(tmpPath, YTDLP_PATH);
    return YTDLP_PATH;
  } catch (e) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureYtdlp(): Promise<string> {
  if (fs.existsSync(YTDLP_PATH) && fs.statSync(YTDLP_PATH).size > 100_000) {
    try {
      fs.chmodSync(YTDLP_PATH, 0o755);
    } catch {
      // ignore
    }
    return YTDLP_PATH;
  }
  if (!initPromise) {
    initPromise = downloadLatestYtdlp().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

export async function updateYtdlp(): Promise<string> {
  try {
    const bin = await ensureYtdlp();
    const out = await new Promise<string>((resolve, reject) => {
      const proc = spawn('python3', [bin, '--update-to', 'nightly'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      proc.stdout.on('data', (c: Buffer) => {
        text += c.toString('utf8');
      });
      proc.stderr.on('data', (c: Buffer) => {
        text += c.toString('utf8');
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0) resolve(text);
        else reject(new Error(text.trim() || `Exit code ${code}`));
      });
    });

    if (/up to date/i.test(out)) {
      return 'موتور دانلود از قبل به‌روز است.';
    }
    if (/updated yt-dlp/i.test(out)) {
      return 'موتور دانلود با موفقیت به‌روزرسانی شد.';
    }
    return 'به‌روزرسانی انجام شد.';
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خطای نامشخص';
    return `به‌روزرسانی ناموفق بود (اینترنت را بررسی کنید): ${msg.slice(0, 120)}`;
  }
}
