import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractUrl,
  registerOutputFile,
  runFfmpegToMp3,
  safeName,
  TEMP_DIR,
  withScheme,
  type StoredFile,
} from './utils.ts';
import { downloadMedia } from './media.ts';

export interface SunoInfo {
  id: string;
  title: string;
  artist: string;
  image: string;
  candidates: string[];
  page: string;
  audioUrl: string;
  duration: number;
}

const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const UUID_EXACT_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SHORT_RE = /suno\.(?:com|ai)\/s\/([A-Za-z0-9_-]+)/i;
const SONG_IN_TEXT_RE =
  /suno\.(?:com|ai)(?:\\?\/)song(?:\\?\/)([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/i;

const API = 'https://studio-api-prod.suno.com';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MIN_AUDIO_BYTES = 50_000;

function hostOk(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'suno.com' || h.endsWith('.suno.com') || h === 'suno.ai' || h.endsWith('.suno.ai');
}

export function normalizeSunoUrl(raw: string): string | null {
  const text = extractUrl(raw);
  if (!text) return null;
  if (UUID_EXACT_RE.test(text.trim())) {
    return `https://suno.com/song/${text.trim().toLowerCase()}`;
  }
  try {
    const u = new URL(withScheme(text));
    if (!hostOk(u.hostname)) return null;
    return `https://${u.hostname}${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

async function httpGetText(url: string, accept: string): Promise<{ status: number; finalUrl: string; body: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_UA,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const text = (await resp.text()).slice(0, 600_000);
    return { status: resp.status, finalUrl: resp.url || url, body: text };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveShort(code: string): Promise<string | null> {
  const { status, finalUrl, body } = await httpGetText(`https://suno.com/s/${code}`, 'text/html,*/*;q=0.8');
  const fromUrl = finalUrl.split('?')[0].match(UUID_RE);
  if (fromUrl) return fromUrl[0].toLowerCase();
  if (status >= 200 && status < 300) {
    const fromSong = body.match(SONG_IN_TEXT_RE);
    if (fromSong) return fromSong[1].toLowerCase();
    const fromBody = body.match(UUID_RE);
    if (fromBody) return fromBody[0].toLowerCase();
  }
  return null;
}

function fixCdn(u: string): string {
  return u.replace('cdn2.suno.ai', 'cdn1.suno.ai');
}

export async function resolveSuno(page: string): Promise<SunoInfo> {
  let id = page.split('?')[0].match(UUID_RE)?.[0]?.toLowerCase() || '';
  if (!id) {
    const shortMatch = page.match(SHORT_RE);
    if (shortMatch) {
      try {
        id = (await resolveShort(shortMatch[1])) || '';
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Unknown error';
        throw new Error(
          `باز کردن لینک کوتاه Suno ممکن نشد: ${msg.slice(0, 100)}\nاینترنت/VPN را بررسی کنید یا لینک کامل suno.com/song/… را وارد کنید.`
        );
      }
    }
  }
  if (!id) {
    throw new Error('شناسهٔ آهنگ از لینک پیدا نشد. لینک را به شکل suno.com/song/… یا suno.com/s/… وارد کنید.');
  }

  let json: Record<string, unknown>;
  try {
    const { status, body } = await httpGetText(`${API}/api/clip/${id}`, 'application/json');
    if (status === 404) {
      throw new Error('این آهنگ در Suno پیدا نشد؛ شاید پاک شده یا لینک اشتباه است.');
    }
    if (status < 200 || status >= 300) {
      throw new Error(`سرور Suno پاسخ نامعتبر داد (HTTP ${status}). چند لحظه بعد دوباره تلاش کنید.`);
    }
    try {
      json = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new Error('پاسخ اطلاعات آهنگ از Suno قابل‌خواندن نبود.');
    }
  } catch (e) {
    if (e instanceof Error && (e.message.includes('Suno') || e.message.includes('آهنگ'))) {
      throw e;
    }
    const msg = e instanceof Error ? e.message : 'Unknown error';
    throw new Error(`اتصال به Suno برقرار نشد: ${msg.slice(0, 100)}\nاینترنت یا VPN خود را بررسی کنید.`);
  }

  const cid = (typeof json.id === 'string' && json.id.trim() ? json.id.trim() : id).toLowerCase();
  const title = typeof json.title === 'string' ? json.title.trim() : '';
  const artist = typeof json.display_name === 'string' ? json.display_name.trim() : '';
  const imageRaw =
    (typeof json.image_url === 'string' && json.image_url) ||
    (typeof json.image_large_url === 'string' && json.image_large_url) ||
    '';
  const image = imageRaw ? fixCdn(imageRaw) : `https://cdn1.suno.ai/image_${cid}.jpeg`;
  const audioUrl = typeof json.audio_url === 'string' ? json.audio_url : '';
  const metadata = (json.metadata && typeof json.metadata === 'object' ? json.metadata : {}) as Record<string, unknown>;
  const duration = typeof metadata.duration === 'number' ? Math.floor(metadata.duration) : 0;

  const streams: string[] = [];
  if (Array.isArray(json.media_urls)) {
    for (const item of json.media_urls) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).url === 'string') {
        const u = (item as Record<string, unknown>).url as string;
        if (u.startsWith('https://') && !streams.includes(u)) streams.push(u);
      }
    }
  }
  const defaultStream = `https://d2lwuy8qc234o3.cloudfront.net/1/clip/${cid}.m4a`;
  if (!streams.includes(defaultStream)) streams.push(defaultStream);

  return {
    id: cid,
    title: title || `Suno-${cid.slice(0, 8)}`,
    artist,
    image,
    candidates: streams,
    page: `https://suno.com/song/${cid}`,
    audioUrl,
    duration,
  };
}

function sniffExtension(filePath: string): string | null {
  try {
    const fd = fs.openSync(filePath, 'r');
    const h = Buffer.alloc(12);
    const n = fs.readSync(fd, h, 0, 12, 0);
    fs.closeSync(fd);
    if (n < 12) return null;
    const s = (from: number, len: number) => h.subarray(from, from + len).toString('latin1');
    const b0 = h[0];
    const b1 = h[1];
    if (s(0, 3) === 'ID3') return 'mp3';
    if (b0 === 0xff && (b1 & 0xe0) === 0xe0) return 'mp3';
    if (s(4, 4) === 'ftyp') return 'm4a';
    if (s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') return 'wav';
    if (s(0, 4) === 'OggS') return 'ogg';
    if (s(0, 4) === 'fLaC') return 'flac';
    return null;
  } catch {
    return null;
  }
}

function validAudio(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const st = fs.statSync(filePath);
  if (st.size < MIN_AUDIO_BYTES) return null;
  return sniffExtension(filePath);
}

async function fetchTo(
  urlStr: string,
  destPath: string,
  rejectText: boolean,
  onProgress: (p: number) => void
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const resp = await fetch(urlStr, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_UA,
        Accept: '*/*',
        'Accept-Encoding': 'identity',
      },
    });
    if (!resp.ok) return `HTTP ${resp.status}`;
    const ctype = (resp.headers.get('content-type') || '').toLowerCase();
    if (rejectText && (ctype.startsWith('text/') || ctype.includes('json') || ctype.includes('xml'))) {
      return `نوع پاسخ نامعتبر (${ctype})`;
    }
    const total = Number(resp.headers.get('content-length') || '0');
    if (!resp.body) return 'پاسخ خالی بود';
    const out = fs.createWriteStream(destPath);
    let done = 0;
    let last = 0;
    const reader = resp.body.getReader();
    try {
      while (true) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        if (value) {
          out.write(Buffer.from(value));
          done += value.byteLength;
          if (total > 0) {
            const p = done / total;
            if (p - last >= 0.01) {
              last = p;
              onProgress(Math.max(0, Math.min(1, p)));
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
    if (total > 0 && done !== total) return 'دانلود ناقص ماند';
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'خطای دریافت';
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRights(id: string): Promise<{ key: Buffer; iv: Buffer }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const resp = await fetch(`${API}/api/mango/rights`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DESKTOP_UA,
        Accept: 'application/json',
        Origin: 'https://suno.com',
        Referer: 'https://suno.com/',
      },
      body: JSON.stringify({ content_params: { content_id: id, content_type: 'clip' } }),
    });
    if (!resp.ok) {
      throw new Error(`سرور کلید Suno خطا داد (HTTP ${resp.status})`);
    }
    const j = (await resp.json()) as { glt: string; key: string; iv: string };
    const userKey = crypto.createHash('sha256').update(j.glt, 'utf8').digest();

    const unwrap = (b64: string, label: string): Buffer => {
      const raw = Buffer.from(b64, 'base64');
      if (raw.length < 28) throw new Error(`دادهٔ ${label} کوتاه است`);
      const nonce = raw.subarray(0, 12);
      const ciphertextAndTag = raw.subarray(12);
      const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);
      const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
      const decipher = crypto.createDecipheriv('aes-256-gcm', userKey, nonce);
      decipher.setAAD(Buffer.from(id, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    };

    const key = unwrap(j.key, 'key');
    const iv = unwrap(j.iv, 'iv');
    if (key.length !== 16) throw new Error(`طول کلید نامعتبر (${key.length})`);
    if (iv.length !== 16) throw new Error(`طول IV نامعتبر (${iv.length})`);
    return { key, iv };
  } finally {
    clearTimeout(timer);
  }
}

async function decryptCtr(srcPath: string, destPath: string, rights: { key: Buffer; iv: Buffer }): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const decipher = crypto.createDecipheriv('aes-128-ctr', rights.key, rights.iv);
    const input = fs.createReadStream(srcPath, { highWaterMark: 64 * 1024 });
    const output = fs.createWriteStream(destPath);
    input.on('error', reject);
    output.on('error', reject);
    decipher.on('error', reject);
    output.on('finish', resolve);
    input.pipe(decipher).pipe(output);
  });
}

async function obtainAudio(
  info: SunoInfo,
  rawFile: string,
  audioFile: string,
  errors: string[],
  onProgress: (p: number, msg: string) => void
): Promise<string | null> {
  const msg = 'در حال دریافت فایل صوتی…';

  if (info.audioUrl.startsWith('http') && !info.audioUrl.includes('forbidden')) {
    const e = await fetchTo(info.audioUrl, audioFile, true, (p) => onProgress(p, msg));
    const ext = e === null ? validAudio(audioFile) : null;
    if (ext) return ext;
    errors.push(`لینک مستقیم: ${e || 'فایل صوتی معتبر نبود'}`);
  }

  {
    const e = await fetchTo(`https://cdn1.suno.ai/${info.id}.mp3`, audioFile, true, (p) => onProgress(p, msg));
    const ext = e === null ? validAudio(audioFile) : null;
    if (ext) return ext;
    errors.push(`CDN: ${e || 'فایل صوتی معتبر نبود'}`);
  }

  let rights: { key: Buffer; iv: Buffer } | null = null;
  for (const stream of info.candidates) {
    onProgress(0, msg);
    const e = await fetchTo(stream, rawFile, false, (p) => onProgress(p * 0.9, msg));
    if (e !== null) {
      errors.push(`استریم: ${e}`);
      continue;
    }
    const clear = validAudio(rawFile);
    if (clear) {
      fs.copyFileSync(rawFile, audioFile);
      return clear;
    }
    try {
      onProgress(0.92, 'در حال رمزگشایی فایل صوتی…');
      if (!rights) rights = await fetchRights(info.id);
      await decryptCtr(rawFile, audioFile, rights);
      const ext = validAudio(audioFile);
      if (ext) return ext;
      errors.push('رمزگشایی: فایل خروجی معتبر نبود');
    } catch (t) {
      const em = t instanceof Error ? t.message : 'خطای رمزگشایی';
      errors.push(`رمزگشایی: ${em.slice(0, 110)}`);
    }
  }

  return null;
}

export async function downloadSuno(
  info: SunoInfo,
  onProgress: (p: number, msg: string) => void
): Promise<StoredFile> {
  const stamp = Date.now();
  const rawFile = path.join(TEMP_DIR, `suno_${stamp}.raw`);
  const audioFile = path.join(TEMP_DIR, `suno_${stamp}.audio`);
  const mp3File = path.join(TEMP_DIR, `suno_${stamp}.mp3`);
  const errors: string[] = [];
  let convertedSrc: string | null = null;

  try {
    onProgress(0, 'در حال دریافت فایل صوتی…');
    const ext = await obtainAudio(info, rawFile, audioFile, errors, onProgress);
    if (ext) {
      const base = safeName(info.title, `Suno-${info.id.slice(0, 8)}`);
      if (ext === 'mp3') {
        const name = `${base}.mp3`;
        onProgress(1, 'در حال ذخیره…');
        return registerOutputFile(audioFile, name);
      }

      const src = path.join(TEMP_DIR, `suno_${stamp}.${ext}`);
      convertedSrc = src;
      fs.renameSync(audioFile, src);
      onProgress(0, 'در حال تبدیل به MP3…');
      const err = await runFfmpegToMp3(src, mp3File, 320, info.duration * 1000, (p) => {
        onProgress(p, 'در حال تبدیل به MP3…');
      });
      if (err === null && fs.existsSync(mp3File) && fs.statSync(mp3File).size > 1000) {
        const name = `${base}.mp3`;
        onProgress(1, 'در حال ذخیره…');
        return registerOutputFile(mp3File, name);
      }
      errors.push(`تبدیل به MP3: ${(err || 'خروجی خالی بود').slice(-100)}`);

      const name = `${base}.${ext}`;
      onProgress(1, 'در حال ذخیره…');
      return registerOutputFile(src, name);
    }

    onProgress(-1, 'تلاش با موتور دانلود داخلی…');
    try {
      return await downloadMedia(
        info.page,
        { title: info.title, uploader: info.artist, durationSec: info.duration, thumbnail: info.image },
        0,
        true,
        (fr) => {
          if (fr >= 0) onProgress(fr, 'دریافت با موتور دانلود داخلی…');
        }
      );
    } catch (e) {
      const em = e instanceof Error ? e.message : '';
      const lastLine = em.split('\n').filter((l) => l.trim()).pop() || '';
      if (lastLine) errors.push(`yt-dlp: ${lastLine.slice(0, 110)}`);
    }

    const uniqueErrors = Array.from(new Set(errors));
    throw new Error(`دانلود انجام نشد.\n${uniqueErrors.join('\n')}\nاینترنت/VPN را بررسی کنید و دوباره تلاش کنید.`);
  } finally {
    for (const f of [rawFile, audioFile, mp3File, convertedSrc]) {
      if (f && fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  }
}
