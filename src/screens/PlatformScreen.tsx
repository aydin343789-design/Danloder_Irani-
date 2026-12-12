import React, { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    AndroidDownloader?: {
      download: (url: string, height: number, platform: string, cookies: string) => void;
      cancel: () => void;
      openDownloads: () => void;
      convertBase64: (data: string, fileName: string, bitrate: number) => void;
    };
    __onNativeDownloadEvent?: (payload: string) => void;
  }
}
import { Pal, fa, subscribeJob } from '../theme';
import { IconName } from '../components/Icons';
import {
  GradientButton,
  MediaOutputBar,
  PreviewCard,
  ProgressState,
  ReadyFile,
  ScreenHeader,
  Segmented,
  StatusView,
  UrlField,
} from '../components/StudioUi';

export interface PlatformConfig {
  id: string;
  title: string;
  subtitle: string;
  hint: string;
  icon: IconName;
  colors: readonly [string, string];
  accent: string;
  hosts: string[];
  options: string[];
  heights: number[];
  wrongLinkMessage: string;
}

const CANCEL_COLORS = ['#E5484D', '#B8324A'] as const;

export const PlatformScreen: React.FC<{
  cfg: PlatformConfig;
  sharedUrl?: string;
}> = ({ cfg, sharedUrl }) => {
  const cookieKey = `sunostudio_cookies_${cfg.id}`;
  const [url, setUrl] = useState('');
  const [selectedOpt, setSelectedOpt] = useState(0);
  const [working, setWorking] = useState(false);
  const [previewTitle, setPreviewTitle] = useState('پیش‌نمایش');
  const [previewMeta, setPreviewMeta] = useState(
    'عنوان، تصویر و مدت ویدیو پس از بررسی لینک اینجا نمایش داده می‌شود.'
  );
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [previewFilled, setPreviewFilled] = useState(false);
  const [progress, setProgress] = useState<ProgressState>({ mode: 'idle', value: 0 });
  const [tone, setTone] = useState<'info' | 'good' | 'bad'>('info');
  const [statusMsg, setStatusMsg] = useState('لینک را بچسبانید، کیفیت را انتخاب کنید و دانلود را بزنید.');
  const [readyFile, setReadyFile] = useState<ReadyFile | null>(null);
  const [openPlayer, setOpenPlayer] = useState(false);

  const [cookies, setCookies] = useState(() => {
    try {
      return localStorage.getItem(cookieKey) || '';
    } catch {
      return '';
    }
  });
  const [showCookieBox, setShowCookieBox] = useState(false);
  const [cookieHint, setCookieHint] = useState(false);

  const activeJobRef = useRef('');
  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (sharedUrl) setUrl(sharedUrl);
  }, [sharedUrl]);

  useEffect(() => {
    return () => { unsubRef.current?.(); };
  }, []);

  useEffect(() => {
    if (!window.AndroidDownloader) return;
    const handleNativeEvent = (event: Event) => {
      if (activeJobRef.current !== 'native') return;
      const payload = (event as CustomEvent<string>).detail;
      let ev: { type?: string; progress?: number; message?: string; fileName?: string };
      try { ev = JSON.parse(payload); } catch { return; }
      if (ev.type === 'progress') {
        const p = ev.progress ?? -1;
        setProgress(p < 0 ? { mode: 'indeterminate', value: 0 } : { mode: 'determinate', value: Math.min(1, p) });
        setTone('info');
        setStatusMsg(ev.message || 'در حال دانلود مستقیم روی گوشی…');
      } else if (ev.type === 'done') {
        setProgress({ mode: 'determinate', value: 1 });
        setTone('good');
        setStatusMsg((ev.message || 'دانلود کامل شد.') + (ev.fileName ? `\n${ev.fileName}` : ''));
        setPreviewTitle(ev.fileName || 'دانلود کامل شد');
        setPreviewMeta('فایل در پوشهٔ Download/Suno Studio ذخیره شده است.');
        setPreviewFilled(true);
        setWorking(false);
        activeJobRef.current = '';
      } else if (ev.type === 'error') {
        setProgress({ mode: 'idle', value: 0 });
        setTone('bad');
        setStatusMsg(ev.message || 'دانلود ناموفق بود.');
        setWorking(false);
        activeJobRef.current = '';
      }
    };
    window.addEventListener('suno-native-download', handleNativeEvent);
    return () => window.removeEventListener('suno-native-download', handleNativeEvent);
  }, []);



  const saveCookies = (next: string) => {
    setCookies(next);
    try {
      if (next.trim()) localStorage.setItem(cookieKey, next);
      else localStorage.removeItem(cookieKey);
    } catch {
      // ignore storage failure
    }
  };

  const updateEngine = async () => {
    if (working) return;
    setProgress({ mode: 'indeterminate', value: 0 });
    setTone('info');
    setStatusMsg('در حال به‌روزرسانی موتور دانلود…');
    try {
      const resp = await fetch('/api/engine/update', { method: 'POST' });
      const data = (await resp.json()) as { message?: string };
      setProgress({ mode: 'idle', value: 0 });
      setStatusMsg(data.message || 'موتور دانلود آماده است.');
    } catch {
      setProgress({ mode: 'idle', value: 0 });
      setStatusMsg('بررسی موتور ناموفق بود.');
    }
  };

  const startOrCancel = async () => {
    if (working) {
      const pid = activeJobRef.current;
      setTone('info');
      setStatusMsg('در حال لغو…');
      if (pid === 'native' && window.AndroidDownloader) {
        window.AndroidDownloader.cancel();
        return;
      }
      if (pid) {
        fetch('/api/media/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ processId: pid }),
        }).catch(() => {});
      }
      return;
    }

    const height = cfg.heights[selectedOpt] ?? 1080;
    unsubRef.current?.();
    setWorking(true);
    setReadyFile(null);
    setOpenPlayer(false);
    setCookieHint(false);
    setProgress({ mode: 'indeterminate', value: 0 });
    setTone('info');
    setStatusMsg('در حال بررسی لینک…');

    try {
      if (window.AndroidDownloader) {
        activeJobRef.current = 'native';
        window.AndroidDownloader.download(url, height, cfg.id, cookies.trim());
        return;
      }
      const resp = await fetch('/api/media/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          height,
          hosts: cfg.hosts,
          wrongLinkMessage: cfg.wrongLinkMessage,
          cookies: cookies.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as { jobId?: string; error?: string };
      if (!resp.ok || !data.jobId) {
        setProgress({ mode: 'idle', value: 0 });
        setTone('bad');
        setStatusMsg(data.error || cfg.wrongLinkMessage);
        setWorking(false);
        return;
      }

      activeJobRef.current = data.jobId;
      unsubRef.current = subscribeJob(data.jobId, (ev) => {
        if (ev.type === 'preview') {
          setPreviewTitle(ev.title || 'video');
          setPreviewMeta(ev.meta || '');
          setCoverUrl(ev.thumbnail || undefined);
          setPreviewFilled(true);
          setTone('info');
          setStatusMsg('در حال دانلود…');
        } else if (ev.type === 'progress') {
          const p = ev.progress ?? -1;
          if (p < 0) {
            setProgress({ mode: 'indeterminate', value: 0 });
            setTone('info');
            setStatusMsg(ev.message || 'در حال پردازش…');
          } else {
            setProgress({ mode: 'determinate', value: p });
            const pct = fa(String(Math.floor(p * 100)));
            setTone('info');
            setStatusMsg(`در حال دانلود… ${pct}٪`);
          }
        } else if (ev.type === 'done' && ev.fileId && ev.fileName) {
          setProgress({ mode: 'determinate', value: 1 });
          setTone('good');
          setStatusMsg(`آمادهٔ ذخیره و پخش: ${ev.fileName}\nبرای پخش روی کارت یا دکمهٔ پایین بزنید.`);
          setReadyFile({
            fileId: ev.fileId,
            fileName: ev.fileName,
            mimeType: ev.mimeType || 'video/mp4',
          });
          activeJobRef.current = '';
          setWorking(false);
        } else if (ev.type === 'error') {
          setProgress({ mode: 'idle', value: 0 });
          const msg = ev.message || 'خطای ناشناخته';
          setTone(msg === 'دانلود لغو شد.' ? 'info' : 'bad');
          setStatusMsg(msg);
          if (ev.needsCookies) {
            setCookieHint(true);
          }
          activeJobRef.current = '';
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
        icon={cfg.icon}
        colors={cfg.colors}
        title={cfg.title}
        subtitle={cfg.subtitle}
        onAction={window.AndroidDownloader ? undefined : updateEngine}
      />

      <div className="mt-5">
        <UrlField
          value={url}
          hint={cfg.hint}
          accent={cfg.accent}
          disabled={working}
          onChange={setUrl}
          onSubmit={startOrCancel}
        />
      </div>

      <div className="mt-3">
        <Segmented
          labels={cfg.options}
          selected={selectedOpt}
          colors={cfg.colors}
          disabled={working}
          onChange={setSelectedOpt}
        />
      </div>

      <div className="mt-3">
        <GradientButton
          colors={working ? CANCEL_COLORS : cfg.colors}
          icon={working ? 'stop' : 'download'}
          label={working ? 'لغو' : 'دانلود'}
          onClick={startOrCancel}
        />
      </div>

      <div className="mt-[18px]">
        <PreviewCard
          icon={cfg.icon}
          accent={cfg.accent}
          title={previewTitle}
          meta={previewMeta}
          coverUrl={coverUrl}
          filled={previewFilled}
          clickable={Boolean(readyFile)}
          onClick={() => readyFile && setOpenPlayer((v) => !v)}
        />
      </div>

      <div className="mt-4">
        <StatusView progress={progress} colors={cfg.colors} tone={tone} message={statusMsg} />
      </div>

      {(cookieHint || cookies.trim() || showCookieBox) && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowCookieBox((v) => !v)}
            className="cursor-pointer text-xs underline-offset-4 hover:underline"
            style={{ color: cookies.trim() ? Pal.GREEN : cfg.accent }}
          >
            {showCookieBox
              ? 'بستن تنظیمات کوکی'
              : cookies.trim()
                ? 'کوکی مرورگر ذخیره شده است (ویرایش / حذف)'
                : 'وارد کردن کوکی مرورگر (cookies.txt) برای رفع محدودیت ضدربات / ورود'}
          </button>

          {showCookieBox && (
            <div
              className="mt-2 rounded-2xl border p-3"
              style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
            >
              <p className="text-[11px] leading-relaxed" style={{ color: Pal.MUTED }}>
                اگر سایت روی سرور ابر خطای ضدربات یا ورود به حساب داد، متن فایل Netscape cookies.txt
                مرورگر را اینجا بچسبانید (روی همین دستگاه ذخیره می‌شود):
              </p>
              <textarea
                dir="ltr"
                rows={4}
                value={cookies}
                onChange={(e) => saveCookies(e.target.value)}
                placeholder="# Netscape HTTP Cookie File"
                className="mt-2 w-full rounded-xl border bg-[#0A0919] p-2.5 text-left font-mono text-[11px] text-[#F5F3FF] placeholder-[#6F6B9E] outline-none"
                style={{ borderColor: Pal.STROKE }}
              />
              {cookies.trim() && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => saveCookies('')}
                    className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px]"
                    style={{ backgroundColor: Pal.SURFACE2, color: Pal.DANGER }}
                  >
                    حذف کوکی
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {readyFile && (
        <div className="mt-4">
          <MediaOutputBar
            file={readyFile}
            accent={cfg.accent}
            openPlayback={openPlayer}
            onTogglePlayback={() => setOpenPlayer((v) => !v)}
          />
        </div>
      )}
    </div>
  );
};
