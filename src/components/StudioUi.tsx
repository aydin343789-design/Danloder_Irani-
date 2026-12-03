import React, { useEffect, useRef, useState } from 'react';
import { Pal, extractUrl } from '../theme';
import { IconName, StudioIcon } from './Icons';

export interface ProgressState {
  mode: 'idle' | 'indeterminate' | 'determinate';
  value: number;
}

export const ThinProgress: React.FC<{
  state: ProgressState;
  colors: readonly [string, string] | readonly string[];
  heightClass?: string;
}> = ({ state, colors, heightClass = 'h-1.5' }) => {
  const grad = `linear-gradient(to left, ${colors.join(', ')})`;
  return (
    <div
      className={`relative w-full overflow-hidden rounded-full ${heightClass}`}
      style={{ backgroundColor: Pal.SURFACE2 }}
    >
      {state.mode === 'indeterminate' && (
        <div
          className="absolute inset-y-0 right-0 w-[38%] rounded-full"
          style={{
            background: grad,
            animation: 'indeterminateSweep 1.3s linear infinite',
          }}
        />
      )}
      {state.mode === 'determinate' && state.value > 0 && (
        <div
          className="h-full rounded-full transition-[width] duration-150 ease-out"
          style={{
            width: `${Math.max(2, Math.min(100, state.value * 100))}%`,
            background: grad,
          }}
        />
      )}
    </div>
  );
};

export const GradientButton: React.FC<{
  colors: readonly [string, string];
  icon: IconName;
  label: string;
  busy?: boolean;
  onClick: () => void;
}> = ({ colors, icon, label, busy = false, onClick }) => {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl text-base font-bold text-white transition-all active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        background: `linear-gradient(to right, ${colors[0]}, ${colors[1]})`,
      }}
    >
      <StudioIcon name={icon} size={22} color="#FFFFFF" />
      <span>{label}</span>
    </button>
  );
};

export const Segmented: React.FC<{
  labels: string[];
  selected: number;
  colors: readonly [string, string];
  disabled?: boolean;
  onChange: (index: number) => void;
}> = ({ labels, selected, colors, disabled = false, onChange }) => {
  return (
    <div
      className={`flex h-11 w-full items-center rounded-[14px] border p-[3px] transition-opacity ${
        disabled ? 'pointer-events-none opacity-50' : ''
      }`}
      style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
    >
      {labels.map((label, idx) => {
        const active = idx === selected;
        return (
          <button
            key={label}
            type="button"
            disabled={disabled}
            onClick={() => onChange(idx)}
            className="flex h-full flex-1 cursor-pointer items-center justify-center truncate rounded-[11px] px-2 text-[13px] transition-all"
            style={
              active
                ? {
                    background: `linear-gradient(to right, ${colors[0]}, ${colors[1]})`,
                    color: '#FFFFFF',
                    fontWeight: 700,
                  }
                : {
                    color: Pal.MUTED,
                    fontWeight: 400,
                  }
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
};

export const UrlField: React.FC<{
  value: string;
  hint: string;
  accent: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  onSubmit: () => void;
}> = ({ value, hint, accent, disabled = false, onChange, onSubmit }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleAction = async () => {
    if (disabled) return;
    if (!value) {
      try {
        const clip = await navigator.clipboard.readText();
        if (clip.trim()) {
          onChange(extractUrl(clip));
          return;
        }
      } catch {
        // Fallback if clipboard API permission isn't granted
      }
      inputRef.current?.focus();
    } else {
      onChange('');
      inputRef.current?.focus();
    }
  };

  return (
    <div
      className="flex h-14 w-full items-center rounded-2xl border pr-3.5 pl-1.5"
      style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
    >
      <input
        ref={inputRef}
        type="url"
        dir="ltr"
        disabled={disabled}
        value={value}
        placeholder={hint}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onSubmit();
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-left text-sm text-[#F5F3FF] placeholder-[#6F6B9E] outline-none disabled:opacity-60"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={handleAction}
        title={value ? 'پاک کردن' : 'چسباندن از کلیپ‌بورد'}
        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/10 active:bg-white/15 disabled:opacity-50"
      >
        <StudioIcon name={value ? 'close' : 'paste'} size={20} color={accent} />
      </button>
    </div>
  );
};

export const PreviewCard: React.FC<{
  icon: IconName;
  accent: string;
  title: string;
  meta: string;
  coverUrl?: string;
  filled?: boolean;
  clickable?: boolean;
  onClick?: () => void;
}> = ({ icon, accent, title, meta, coverUrl, filled = false, clickable = false, onClick }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [coverUrl]);

  const Tag = clickable ? 'button' : 'div';
  return (
    <Tag
      {...(clickable ? { type: 'button' as const, onClick } : {})}
      className={`flex w-full items-center rounded-[18px] border p-3 text-right transition-colors ${
        clickable ? 'cursor-pointer hover:bg-[#191638] active:scale-[0.99]' : ''
      }`}
      style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
    >
      <div
        className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl"
        style={{ backgroundColor: Pal.SURFACE2 }}
      >
        {coverUrl && !imgFailed ? (
          <img
            src={coverUrl}
            alt={title}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <StudioIcon name={icon} size={30} color={accent} />
        )}
      </div>
      <div className="mr-3 min-w-0 flex-1">
        <div
          className="line-clamp-2 text-[15px] font-bold leading-snug"
          style={{ color: filled ? Pal.TEXT : Pal.MUTED }}
        >
          {title}
        </div>
        {meta ? (
          <div className="mt-1 line-clamp-2 text-xs leading-relaxed" style={{ color: Pal.MUTED }}>
            {meta}
          </div>
        ) : null}
      </div>
    </Tag>
  );
};

export const StatusView: React.FC<{
  progress: ProgressState;
  colors: readonly [string, string];
  tone: 'info' | 'good' | 'bad';
  message: string;
}> = ({ progress, colors, tone, message }) => {
  const textColor = tone === 'good' ? Pal.GREEN : tone === 'bad' ? Pal.DANGER : Pal.MUTED;
  return (
    <div className="w-full">
      <ThinProgress state={progress} colors={colors} heightClass="h-1.5" />
      <p
        className="mt-2.5 whitespace-pre-line text-[13px] leading-[1.45] line-clamp-5"
        style={{ color: textColor }}
      >
        {message}
      </p>
    </div>
  );
};

export const ScreenHeader: React.FC<{
  icon: IconName;
  colors: readonly [string, string];
  title: string;
  subtitle: string;
  onAction?: () => void;
}> = ({ icon, colors, title, subtitle, onAction }) => {
  return (
    <div className="flex w-full items-center">
      <div
        className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[15px]"
        style={{
          background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`,
        }}
      >
        <StudioIcon name={icon} size={23} color="#FFFFFF" />
      </div>
      <div className="mr-3 min-w-0 flex-1">
        <h1 className="text-xl font-bold leading-tight" style={{ color: Pal.TEXT }}>
          {title}
        </h1>
        <p className="mt-0.5 truncate text-xs" style={{ color: Pal.MUTED }}>
          {subtitle}
        </p>
      </div>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          title="به‌روزرسانی موتور دانلود"
          className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors hover:bg-white/10 active:scale-95"
          style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
        >
          <StudioIcon name="refresh" size={20} color={Pal.MUTED} />
        </button>
      )}
    </div>
  );
};

export interface NavItemConfig {
  label: string;
  icon: IconName;
  color: string;
}

export const NavBar: React.FC<{
  items: NavItemConfig[];
  selected: number;
  onSelect: (index: number) => void;
}> = ({ items, selected, onSelect }) => {
  return (
    <nav
      className="flex h-[68px] w-full shrink-0 items-center border-t"
      style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
    >
      {items.map((item, i) => {
        const active = i === selected;
        return (
          <button
            key={item.label}
            type="button"
            onClick={() => onSelect(i)}
            className="flex h-full flex-1 cursor-pointer flex-col items-center justify-center gap-0.5"
          >
            <div
              className="flex h-[30px] w-[54px] items-center justify-center rounded-[15px] transition-transform duration-150"
              style={
                active
                  ? {
                      backgroundColor: `${item.color}2E`,
                      border: `1px solid ${item.color}66`,
                      transform: 'scale(1.06)',
                    }
                  : { transform: 'scale(1)' }
              }
            >
              <StudioIcon name={item.icon} size={21} color={active ? item.color : Pal.DIM} />
            </div>
            <span
              className="text-[11px] leading-tight"
              style={{
                color: active ? Pal.TEXT : Pal.DIM,
                fontWeight: active ? 700 : 400,
              }}
            >
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};

export interface ReadyFile {
  fileId: string;
  fileName: string;
  mimeType: string;
}

export const MediaOutputBar: React.FC<{
  file: ReadyFile;
  accent: string;
  openPlayback: boolean;
  onTogglePlayback: () => void;
}> = ({ file, accent, openPlayback, onTogglePlayback }) => {
  const streamUrl = `/api/files/${encodeURIComponent(file.fileId)}`;
  const downloadUrl = `${streamUrl}?download=1`;
  const isVideo = file.mimeType.startsWith('video/');

  return (
    <div
      className="w-full rounded-2xl border p-3"
      style={{ backgroundColor: Pal.SURFACE, borderColor: Pal.STROKE }}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onTogglePlayback}
          className="flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90"
          style={{ backgroundColor: Pal.SURFACE2, border: `1px solid ${Pal.STROKE}` }}
        >
          <StudioIcon name={openPlayback ? 'stop' : 'play'} size={16} color={accent} />
          <span>{openPlayback ? 'بستن پخش‌کننده' : 'پخش در مرورگر'}</span>
        </button>
        <a
          href={downloadUrl}
          download={file.fileName}
          className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90"
          style={{ backgroundColor: accent }}
        >
          <StudioIcon name="download" size={16} color="#FFFFFF" />
          <span>ذخیره فایل</span>
        </a>
      </div>
      {openPlayback && (
        <div className="mt-3 overflow-hidden rounded-xl bg-black/50">
          {isVideo ? (
            <video src={streamUrl} controls autoPlay className="max-h-56 w-full rounded-xl" />
          ) : (
            <audio src={streamUrl} controls autoPlay className="w-full" />
          )}
        </div>
      )}
    </div>
  );
};
