import React, { useEffect, useRef, useState } from 'react';
import { Pal, fa, humanSize, subscribeJob } from '../theme';
import {
  GradientButton,
  MediaOutputBar,
  PreviewCard,
  ProgressState,
  ReadyFile,
  ScreenHeader,
  Segmented,
  StatusView,
} from '../components/StudioUi';

const COLORS = [Pal.CYAN, Pal.GREEN] as const;
const BITRATES = [128, 192, 320] as const;

export const ConverterScreen: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [selectedBitrateIdx, setSelectedBitrateIdx] = useState(1);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<ProgressState>({ mode: 'idle', value: 0 });
  const [tone, setTone] = useState<'info' | 'good' | 'bad'>('info');
  const [statusMsg, setStatusMsg] = useState('ابتدا فایل را انتخاب کنید؛ خروجی با فرمت MP3 آماده می‌شود.');
  const [readyFile, setReadyFile] = useState<ReadyFile | null>(null);
  const [openPlayer, setOpenPlayer] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const choose = () => {
    if (working) return;
    inputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    setFile(picked);
    setReadyFile(null);
    setOpenPlayer(false);
    setProgress({ mode: 'idle', value: 0 });
    setTone('info');
    setStatusMsg('آمادهٔ تبدیل. کیفیت را انتخاب و دکمه را بزنید.');
    e.target.value = '';
  };

  const convert = () => {
    if (working) return;
    if (!file) {
      setTone('bad');
      setStatusMsg('ابتدا یک فایل انتخاب کنید.');
      return;
    }

    const kbps = BITRATES[selectedBitrateIdx] ?? 192;
    unsubRef.current?.();
    setWorking(true);
    setReadyFile(null);
    setOpenPlayer(false);
    setProgress({ mode: 'indeterminate', value: 0 });
    setTone('info');
    setStatusMsg('در حال شروع…');

    const form = new FormData();
    form.append('file', file);
    form.append('fileName', file.name);
    form.append('kbps', String(kbps));

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/convert');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const frac = ev.loaded / ev.total;
        setProgress({ mode: 'determinate', value: frac * 0.3 });
        setTone('info');
        setStatusMsg(`در حال ارسال فایل… ${fa(String(Math.floor(frac * 100)))}٪`);
      }
    };

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText) as { jobId?: string; error?: string };
        if (xhr.status < 200 || xhr.status >= 300 || !data.jobId) {
          setProgress({ mode: 'idle', value: 0 });
          setTone('bad');
          setStatusMsg(data.error || 'تبدیل ناموفق بود.');
          setWorking(false);
          return;
        }

        unsubRef.current = subscribeJob(data.jobId, (ev) => {
          if (ev.type === 'progress') {
            const p = ev.progress ?? -1;
            if (p < 0) {
              setProgress({ mode: 'indeterminate', value: 0 });
            } else {
              setProgress({ mode: 'determinate', value: 0.3 + p * 0.7 });
            }
            const pct = p >= 0.01 && p <= 0.99 ? ` ${fa(String(Math.floor(p * 100)))}٪` : '';
            setTone('info');
            setStatusMsg((ev.message || 'در حال تبدیل به MP3…') + pct);
          } else if (ev.type === 'done' && ev.fileId && ev.fileName) {
            setProgress({ mode: 'determinate', value: 1 });
            setTone('good');
            setStatusMsg(`ذخیره شد: ${ev.fileName}\nبرای پخش روی کارت یا دکمهٔ پایین بزنید.`);
            setReadyFile({
              fileId: ev.fileId,
              fileName: ev.fileName,
              mimeType: ev.mimeType || 'audio/mpeg',
            });
            setWorking(false);
          } else if (ev.type === 'error') {
            setProgress({ mode: 'idle', value: 0 });
            setTone('bad');
            setStatusMsg(ev.message || 'تبدیل ناموفق بود.');
            setWorking(false);
          }
        });
      } catch {
        setProgress({ mode: 'idle', value: 0 });
        setTone('bad');
        setStatusMsg('پاسخ نامعتبر از سرور.');
        setWorking(false);
      }
    };

    xhr.onerror = () => {
      setProgress({ mode: 'idle', value: 0 });
      setTone('bad');
      setStatusMsg('ارسال فایل ناموفق بود.');
      setWorking(false);
    };

    xhr.send(form);
  };

  return (
    <div className="flex flex-col px-[18px] pt-3.5 pb-4">
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,video/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <ScreenHeader
        icon="convert"
        colors={COLORS}
        title="مبدل MP3"
        subtitle="تبدیل WAV و هر فایل صوتی یا ویدیویی به MP3"
      />

      <div className="mt-5">
        <PreviewCard
          icon="folder"
          accent={Pal.CYAN}
          title={file ? file.name : 'انتخاب فایل'}
          meta={
            file
              ? fa(humanSize(file.size))
              : 'برای انتخاب فایل صوتی یا ویدیویی از دستگاه اینجا بزنید.'
          }
          filled={Boolean(file)}
          clickable={true}
          onClick={() => (readyFile ? setOpenPlayer((v) => !v) : choose())}
        />
      </div>

      <div className="mt-4 text-xs" style={{ color: Pal.MUTED }}>
        کیفیت خروجی
      </div>
      <div className="mt-1.5">
        <Segmented
          labels={['۱۲۸ kbps', '۱۹۲ kbps', '۳۲۰ kbps']}
          selected={selectedBitrateIdx}
          colors={COLORS}
          disabled={working}
          onChange={setSelectedBitrateIdx}
        />
      </div>

      <div className="mt-3.5">
        <GradientButton
          colors={COLORS}
          icon="convert"
          label="تبدیل به MP3"
          busy={working}
          onClick={convert}
        />
      </div>

      <div className="mt-4">
        <StatusView progress={progress} colors={COLORS} tone={tone} message={statusMsg} />
      </div>

      {readyFile && (
        <div className="mt-4">
          <MediaOutputBar
            file={readyFile}
            accent={Pal.CYAN}
            openPlayback={openPlayer}
            onTogglePlayback={() => setOpenPlayer((v) => !v)}
          />
        </div>
      )}
    </div>
  );
};
