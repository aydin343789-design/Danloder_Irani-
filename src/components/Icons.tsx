import React from 'react';

export type IconName =
  | 'music'
  | 'play'
  | 'camera'
  | 'facebook'
  | 'convert'
  | 'download'
  | 'paste'
  | 'close'
  | 'folder'
  | 'refresh'
  | 'stop';

const PATHS: Record<IconName, { d: string; fillRule?: 'evenodd' | 'nonzero' }> = {
  music: {
    d: 'M12,3v10.55c-0.59,-0.34 -1.27,-0.55 -2,-0.55 -2.21,0 -4,1.79 -4,4s1.79,4 4,4 4,-1.79 4,-4V7h4V3h-6z',
  },
  play: {
    d: 'M4,6H20A2,2 0 0 1 22,8V16A2,2 0 0 1 20,18H4A2,2 0 0 1 2,16V8A2,2 0 0 1 4,6ZM10,9.2L15.2,12L10,14.8Z',
    fillRule: 'evenodd',
  },
  camera: {
    d: 'M12,12m-3.2,0a3.2,3.2 0,1 1,6.4 0a3.2,3.2 0,1 1,-6.4 0M9,2L7.17,4H4c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2h-3.17L15,2H9zm3,15c-2.76,0 -5,-2.24 -5,-5s2.24,-5 5,-5 5,2.24 5,5 -2.24,5 -5,5z',
  },
  facebook: {
    d: 'M14,8V6c0,-0.55 0.45,-1 1,-1h2V1h-3c-2.76,0 -4,1.9 -4,4v3H7v4h3v10h4V12h3l1,-4h-4z',
  },
  convert: {
    d: 'M6.99,11L3,15l3.99,4v-3H14v-2H6.99v-3zM21,9l-3.99,-4v3H10v2h7.01v3L21,9z',
  },
  download: {
    d: 'M19,9h-4V3H9v6H5l7,7 7,-7zM5,18v2h14v-2H5z',
  },
  paste: {
    d: 'M19,2h-4.18C14.4,0.84 13.3,0 12,0c-1.3,0 -2.4,0.84 -2.82,2H5c-1.1,0 -2,0.9 -2,2v16c0,1.1 0.9,2 2,2h14c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2zM12,2c0.55,0 1,0.45 1,1s-0.45,1 -1,1 -1,-0.45 -1,-1 0.45,-1 1,-1zM19,20H5V4h2v3h10V4h2v16z',
  },
  close: {
    d: 'M19,6.41L17.59,5 12,10.59 6.41,5 5,6.41 10.59,12 5,17.59 6.41,19 12,13.41 17.59,19 19,17.59 13.41,12z',
  },
  folder: {
    d: 'M10,4H4c-1.1,0 -1.99,0.9 -1.99,2L2,18c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V8c0,-1.1 -0.9,-2 -2,-2h-8l-2,-2z',
  },
  refresh: {
    d: 'M17.65,6.35C16.2,4.9 14.21,4 12,4c-4.42,0 -7.99,3.58 -7.99,8s3.57,8 7.99,8c3.73,0 6.84,-2.55 7.73,-6h-2.08c-0.82,2.33 -3.04,4 -5.65,4 -3.31,0 -6,-2.69 -6,-6s2.69,-6 6,-6c1.66,0 3.14,0.69 4.22,1.78L13,11h7V4l-2.35,2.35z',
  },
  stop: {
    d: 'M6,6h12v12H6z',
  },
};

export const StudioIcon: React.FC<{
  name: IconName;
  size?: number;
  color?: string;
  className?: string;
}> = ({ name, size = 22, color = 'currentColor', className = '' }) => {
  const info = PATHS[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color}
      className={className}
      aria-hidden="true"
    >
      <path d={info.d} fillRule={info.fillRule} clipRule={info.fillRule} />
    </svg>
  );
};
