export const Pal = {
  BG: '#0A0919',
  SURFACE: '#13112B',
  SURFACE2: '#1D1A3F',
  STROKE: '#2D2966',
  TEXT: '#F5F3FF',
  MUTED: '#A9A5D0',
  DIM: '#6F6B9E',
  GOLD: '#F6C453',
  VIOLET: '#8B5CF6',
  CYAN: '#22D3EE',
  MAGENTA: '#EC4899',
  RED: '#FF4D5E',
  BLUE: '#2F7DFF',
  GREEN: '#34D399',
  DANGER: '#FF7A7A',
} as const;

export function fa(s: string): string {
  return s.replace(/\d/g, (ch) => '۰۱۲۳۴۵۶۷۸۹'[Number(ch)]);
}

export function humanSize(bytes: number): string {
  if (bytes <= 0) return '';
  const mb = bytes / 1048576;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.floor(bytes / 1024)} KB`;
}

export function extractUrl(s: string): string {
  const m = s.match(/https?:\/\/[^\s]+/i);
  const v = (m ? m[0] : s).trim();
  return v.replace(/[.,)\]"']+$/g, '');
}

export interface JobEvent {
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

export function subscribeJob(jobId: string, onEvent: (ev: JobEvent) => void): () => void {
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  es.onmessage = (msg) => {
    try {
      const ev = JSON.parse(msg.data) as JobEvent;
      onEvent(ev);
      if (ev.type === 'done' || ev.type === 'error') {
        es.close();
      }
    } catch {
      // ignore malformed chunk
    }
  };
  es.onerror = () => {
    es.close();
  };
  return () => es.close();
}
