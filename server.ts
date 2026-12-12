import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import {
  friendlyError,
  getOutputFile,
  hostMatches,
  hostOf,
  probeDurationMs,
  registerOutputFile,
  runFfmpegToMp3,
  safeName,
  TEMP_DIR,
  UPLOADS_DIR,
  withScheme,
  extractUrl,
} from './server/utils.ts';
import { downloadSuno, normalizeSunoUrl, resolveSuno } from './server/suno.ts';
import { downloadMedia, fetchMediaInfo, resolveRedirect } from './server/media.ts';
import { ensureYtdlp, updateYtdlp } from './server/ytdlp.ts';

interface JobEvent {
  type: 'progress' | 'preview' | 'done' | 'error';
  progress?: number;
  message?: string;
  title?: string;
  meta?: string;
  thumbnail?: string;
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  note?: string;
  needsCookies?: boolean;
}

interface ActiveJob {
  controller: AbortController;
  events: JobEvent[];
  finished: boolean;
  listeners: Set<(ev: JobEvent) => void>;
}

const jobs = new Map<string, ActiveJob>();

function createJob(jobId: string): ActiveJob {
  const job: ActiveJob = {
    controller: new AbortController(),
    events: [],
    finished: false,
    listeners: new Set(),
  };
  jobs.set(jobId, job);
  setTimeout(() => jobs.delete(jobId), 15 * 60 * 1000);
  return job;
}

function emitJob(job: ActiveJob, ev: JobEvent): void {
  job.events.push(ev);
  if (ev.type === 'done' || ev.type === 'error') {
    job.finished = true;
  }
  for (const listener of job.listeners) {
    listener(ev);
  }
}

function formatDurationFa(sec: number): string {
  if (sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const raw =
    h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${m}:${String(s).padStart(2, '0')}`;
  return raw.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

const upload = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 250 * 1024 * 1024 },
});

async function startServer() {
  void ensureYtdlp().catch(() => {});
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // SSE stream for background jobs
  app.get('/api/jobs/:id/events', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    for (const ev of job.events) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
    if (job.finished) {
      res.end();
      return;
    }

    const listener = (ev: JobEvent) => {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (ev.type === 'done' || ev.type === 'error') {
        job.listeners.delete(listener);
        res.end();
      }
    };
    job.listeners.add(listener);

    req.on('close', () => {
      job.listeners.delete(listener);
    });
  });

  // Cancel an active download job
  app.post('/api/media/cancel', (req, res) => {
    const processId = typeof req.body?.processId === 'string' ? req.body.processId : '';
    const job = jobs.get(processId);
    if (job) {
      job.controller.abort();
    }
    res.json({ ok: true });
  });

  // Engine refresh check (mirrors Engine.update)
  app.post('/api/engine/update', async (_req, res) => {
    const message = await updateYtdlp();
    res.json({ message });
  });

  // Safe image proxy so Instagram/Facebook CORP headers do not block cover thumbnails
  app.get('/api/proxy/image', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).end();
      return;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      res.status(400).end();
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(parsed.toString(), {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      });
      const ctype = resp.headers.get('content-type') || '';
      if (!resp.ok || !ctype.startsWith('image/')) {
        res.status(404).end();
        return;
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength > 5 * 1024 * 1024) {
        res.status(413).end();
        return;
      }
      res.setHeader('Content-Type', ctype);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(502).end();
    } finally {
      clearTimeout(timer);
    }
  });

  // Suno: start resolve + download job
  app.post('/api/suno/start', (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const page = normalizeSunoUrl(rawUrl);
    if (!page) {
      res.status(400).json({ error: 'لینک معتبر Suno وارد کنید؛ مثل suno.com/song/…' });
      return;
    }

    const jobId = `suno-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const job = createJob(jobId);
    res.json({ jobId });

    void (async () => {
      try {
        emitJob(job, { type: 'progress', progress: -1, message: 'در حال خواندن اطلاعات آهنگ…' });
        const info = await resolveSuno(page);
        emitJob(job, {
          type: 'preview',
          title: info.title,
          meta: info.artist || 'Suno',
          thumbnail: info.image ? `/api/proxy/image?url=${encodeURIComponent(info.image)}` : '',
        });
        emitJob(job, { type: 'progress', progress: 0, message: 'در حال دریافت فایل صوتی…' });
        const stored = await downloadSuno(info, (p, msg) => {
          emitJob(job, { type: 'progress', progress: p, message: msg });
        });
        emitJob(job, {
          type: 'done',
          fileId: stored.id,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'خطای ناشناخته';
        emitJob(job, { type: 'error', message: msg });
      }
    })();
  });

  // YouTube / Instagram / Facebook: start download job
  app.post('/api/media/start', (req, res) => {
    const rawText = typeof req.body?.url === 'string' ? req.body.url : '';
    const heightLimit = Number(req.body?.height ?? 1080);
    const audioOnly = heightLimit === 0;
    const hosts = Array.isArray(req.body?.hosts) ? (req.body.hosts as string[]) : [];
    const wrongLinkMessage =
      typeof req.body?.wrongLinkMessage === 'string' ? req.body.wrongLinkMessage : 'لینک نامعتبر است.';
    const cookies = typeof req.body?.cookies === 'string' ? req.body.cookies : '';

    const url = withScheme(extractUrl(rawText));
    if (!rawText.trim() || (hosts.length > 0 && !hostMatches(hostOf(url), hosts))) {
      res.status(400).json({ error: wrongLinkMessage });
      return;
    }

    const jobId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const job = createJob(jobId);
    res.json({ jobId });

    void (async () => {
      try {
        emitJob(job, { type: 'progress', progress: -1, message: 'در حال بررسی لینک…' });
        const isFb = hostMatches(hostOf(url), ['facebook.com', 'fb.watch', 'fb.com']);
        const target =
          isFb && (url.includes('/share/') || url.includes('fb.watch')) ? await resolveRedirect(url) : url;

        const info = await fetchMediaInfo(target, job.controller.signal, cookies);
        if (job.controller.signal.aborted) {
          throw new Error('دانلود لغو شد.');
        }

        const meta = [info.uploader, formatDurationFa(info.durationSec)].filter(Boolean).join('  •  ');
        emitJob(job, {
          type: 'preview',
          title: info.title,
          meta,
          thumbnail: info.thumbnail ? `/api/proxy/image?url=${encodeURIComponent(info.thumbnail)}` : '',
        });
        emitJob(job, { type: 'progress', progress: 0, message: 'در حال دانلود…' });

        const stored = await downloadMedia(
          target,
          info,
          heightLimit <= 0 ? 100000 : heightLimit,
          audioOnly,
          (frac, stage) => {
            if (stage === 'processing') {
              emitJob(job, {
                type: 'progress',
                progress: -1,
                message: 'در حال پردازش و ادغام صدا و تصویر…',
              });
            } else {
              emitJob(job, {
                type: 'progress',
                progress: frac,
                message: 'در حال دانلود…',
              });
            }
          },
          job.controller.signal,
          cookies
        );

        emitJob(job, {
          type: 'done',
          fileId: stored.id,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
        });
      } catch (e) {
        const raw = e instanceof Error ? e.message : 'خطای ناشناخته';
        if (job.controller.signal.aborted || raw === 'دانلود لغو شد.') {
          emitJob(job, { type: 'error', message: 'دانلود لغو شد.' });
        } else {
          const low = raw.toLowerCase();
          const needsCookies =
            low.includes('not a bot') ||
            low.includes('sign in to confirm') ||
            low.includes('cookies') ||
            low.includes('login') ||
            low.includes('registered users');
          emitJob(job, { type: 'error', message: friendlyError(raw), needsCookies });
        }
      }
    })();
  });

  // MP3 Converter: upload audio/video and convert with FFmpeg
  app.post('/api/convert', upload.single('file'), (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'ابتدا یک فایل انتخاب کنید.' });
      return;
    }

    const kbpsRaw = Number(req.body?.kbps || 192);
    const kbps = kbpsRaw === 128 || kbpsRaw === 320 ? kbpsRaw : 192;
    const originalName = typeof req.body?.fileName === 'string' && req.body.fileName ? req.body.fileName : file.originalname;
    const base = safeName(originalName.replace(/\.[^.]+$/, ''), 'audio');

    const jobId = `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const job = createJob(jobId);
    res.json({ jobId });

    void (async () => {
      const outMp3 = path.join(TEMP_DIR, `out_${Date.now()}.mp3`);
      try {
        emitJob(job, { type: 'progress', progress: -1, message: 'در حال آماده‌سازی فایل…' });
        const durationMs = await probeDurationMs(file.path);
        emitJob(job, { type: 'progress', progress: 0, message: 'در حال تبدیل به MP3…' });
        const err = await runFfmpegToMp3(file.path, outMp3, kbps, durationMs, (p) => {
          emitJob(job, { type: 'progress', progress: p, message: 'در حال تبدیل به MP3…' });
        });
        if (err !== null || !fs.existsSync(outMp3) || fs.statSync(outMp3).size <= 1000) {
          throw new Error(`تبدیل ناموفق بود. ${(err || '').slice(-160)}`);
        }
        const outName = `${base}.mp3`;
        emitJob(job, { type: 'progress', progress: 1, message: 'در حال ذخیره…' });
        const stored = registerOutputFile(outMp3, outName);
        emitJob(job, {
          type: 'done',
          fileId: stored.id,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'تبدیل ناموفق بود.';
        emitJob(job, { type: 'error', message: msg });
      } finally {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
        try {
          if (fs.existsSync(outMp3)) fs.unlinkSync(outMp3);
        } catch {
          // ignore
        }
      }
    })();
  });

  // Serve generated audio/video files (stream inline or download)
  app.get('/api/files/:id', (req, res) => {
    const record = getOutputFile(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'فایل پیدا نشد یا منقضی شده است.' });
      return;
    }
    res.setHeader('Content-Type', record.mimeType);
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(record.fileName)}`);
    }
    res.sendFile(record.filePath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Suno Studio server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
