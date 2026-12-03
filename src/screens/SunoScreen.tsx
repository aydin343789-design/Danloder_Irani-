import React, { useEffect, useRef, useState } from 'react';
import { Pal, extractUrl, fa, subscribeJob } from '../theme';
import {
  GradientButton,
  MediaOutputBar,
  PreviewCard,
  ProgressState,
  ReadyFile,
  ScreenHeader,
  StatusView,
  UrlField,
} from '../components/StudioUi';

const COLORS = [Pal.VIOLET, Pal.MAGENTA] as const;

export const SunoScreen: React.FC<{ sharedUrl?: string }> = ({ sharedUrl }) => {
  const [url, setUrl] = useState('');
  const [working, setWorking] = useState(false);
  const [previewTitle, setPreviewTitle] = useState('پیش‌نمایش آهنگ');
  const [previewMeta, setPreviewMeta] = useState('پس از بررسی لینک، عنوان و کاور اینجا نمایش داده می‌شود.');
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [previewFilled, setPreviewFilled] = useState(false);
  const [progress, setProgress] = useState<ProgressState>({ mode: 'idle', value: 0 });
  const [tone, setTone] = useState<'info' | 'good' | 'bad'>('info');
  const [statusMsg, setStatusMsg] = useState('لینک صفحهٔ یک آهنگ عمومی Suno را بچسبانید و دکمه را بزنید.');
  const [readyFile, setReadyFile] = useState<ReadyFile | null>(null);
  const [openPlayer, setOpenPlayer] = useState(false);

  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (sharedUrl) setUrl(sharedUrl);
  }, [sharedUrl]);

  useEffect(() => {
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const start = async () => {
    if (working) return;
    const cleaned = extractUrl(url);
    if (!cleaned) {
      setTone('bad');
      setStatusMsg('لینک معتبر Suno وارد کنید؛ مثل suno.com/song/…');
      return;
    }

    unsubRef.current?.();
    setWorking(true);
    setReadyFile(null);
    setOpenPlayer(false);
    setProgress({ mode: 'indeterminate', value: 0 });
    setTone('info');
    setStatusMsg('در حال خواندن اطلاعات آهنگ…');

    try {
      const resp = await fetch('/api/suno/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleaned }),
      });
      const data = (await resp.json()) as { jobId?: string; error?: string };
      if (!resp.ok || !data.jobId) {
        setProgress({ mode: 'idle', value: 0 });
        setTone('bad');
        setStatusMsg(data.error || 'لینک معتبر Suno وارد کنید؛ مثل suno.com/song/…');
        setWorking(false);
        return;
      }

      unsubRef.current = subscribeJob(data.jobId, (ev) => {
        if (ev.type === 'preview') {
          setPreviewTitle(ev.title || 'Suno');
          setPreviewMeta(ev.meta || 'Suno');
          setCoverUrl(ev.thumbnail || undefined);
          setPreviewFilled(true);
          setTone('info');
          setStatusMsg('در حال دریافت فایل صوتی…');
        } else if (ev.type === 'progress') {
          const p = ev.progress ?? -1;
          if (p < 0) {
            setProgress({ mode: 'indeterminate', value: 0 });
          } else {
            setProgress({ mode: 'determinate', value: p });
          }
          const pct = p >= 0.01 && p <= 0.99 ? ` ${fa(String(Math.floor(p * 100)))}٪` : '';
          setTone('info');
          setStatusMsg((ev.message || 'در حال دریافت…') + pct);
        } else if (ev.type === 'done' && ev.fileId && ev.fileName) {
          setProgress({ mode: 'determinate', value: 1 });
          setTone('good');
          setStatusMsg(`آمادهٔ ذخیره و پخش: ${ev.fileName}\nبرای پخش روی کارت یا دکمهٔ پایین بزنید.`);
          setReadyFile({
            fileId: ev.fileId,
            fileName: ev.fileName,
            mimeType: ev.mimeType || 'audio/mpeg',
          });
          setWorking(false);
        } else if (ev.type === 'error') {
          setProgress({ mode: 'idle', value: 0 });
          setTone('bad');
          setStatusMsg(ev.message || 'خطای ناشناخته');
          setWorking(false);
        }
      });
    } catch {
      setProgress({ mode: 'idle', value: 0 });
      setTone('bad');
      setStatusMsg('اتصال به سرور برقرار نشد.');
      setWorking(false);
    }
  };

  return (
    <div className="flex flex-col px-[18px] pt-3.5 pb-4">
      <ScreenHeader
        icon="music"
        colors={COLORS}
        title="Suno Studio"
        subtitle="دانلود آهنگ از لینک عمومی Suno با فرمت MP3"
      />

      <div className="mt-5">
        <UrlField
          value={url}
          hint="https://suno.com/song/…"
          accent={Pal.VIOLET}
          disabled={working}
          onChange={setUrl}
          onSubmit={start}
        />
      </div>

      <div className="mt-3">
        <GradientButton
          colors={COLORS}
          icon="download"
          label="دانلود MP3"
          busy={working}
          onClick={start}
        />
      </div>

      <div className="mt-[18px]">
        <PreviewCard
          icon="music"
          accent={Pal.VIOLET}
          title={previewTitle}
          meta={previewMeta}
          coverUrl={coverUrl}
          filled={previewFilled}
          clickable={Boolean(readyFile)}
          onClick={() => readyFile && setOpenPlayer((v) => !v)}
        />
      </div>

      <div className="mt-4">
        <StatusView progress={progress} colors={COLORS} tone={tone} message={statusMsg} />
      </div>

      {readyFile && (
        <div className="mt-4">
          <MediaOutputBar
            file={readyFile}
            accent={Pal.VIOLET}
            openPlayback={openPlayer}
            onTogglePlayback={() => setOpenPlayer((v) => !v)}
          />
        </div>
      )}
    </div>
  );
};
