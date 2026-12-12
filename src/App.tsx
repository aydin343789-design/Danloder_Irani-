import React, { useEffect, useState } from 'react';
import { Pal, extractUrl } from './theme';
import { NavBar, NavItemConfig } from './components/StudioUi';
import { SplashIntro } from './components/SplashIntro';
import { SunoScreen } from './screens/SunoScreen';
import { PlatformConfig, PlatformScreen } from './screens/PlatformScreen';
import { ConverterScreen } from './screens/ConverterScreen';

const NAV_ITEMS: NavItemConfig[] = [
  { label: 'Suno', icon: 'music', color: Pal.GOLD },
  { label: 'یوتیوب', icon: 'play', color: Pal.RED },
  { label: 'اینستاگرام', icon: 'camera', color: Pal.MAGENTA },
  { label: 'فیسبوک', icon: 'facebook', color: Pal.BLUE },
  { label: 'مبدل MP3', icon: 'convert', color: Pal.CYAN },
];

const YOUTUBE_CFG: PlatformConfig = {
  id: 'youtube',
  title: 'یوتیوب',
  subtitle: 'دانلود ویدیو و موسیقی از یوتیوب',
  hint: 'https://youtu.be/…',
  icon: 'play',
  colors: ['#FF2D55', '#FF6A3D'],
  accent: Pal.RED,
  hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  options: ['ویدیو 1080', 'ویدیو 720', 'فقط صدا MP3'],
  heights: [1080, 720, 0],
  wrongLinkMessage: 'لینک یوتیوب وارد کنید (youtube.com یا youtu.be).',
};

const INSTAGRAM_CFG: PlatformConfig = {
  id: 'instagram',
  title: 'اینستاگرام',
  subtitle: 'دانلود ریلز و ویدیوهای عمومی',
  hint: 'https://www.instagram.com/reel/…',
  icon: 'camera',
  colors: ['#C13584', '#FD8D32'],
  accent: Pal.MAGENTA,
  hosts: ['instagram.com', 'instagr.am'],
  options: ['ویدیو / ریلز', 'فقط صدا MP3'],
  heights: [100000, 0],
  wrongLinkMessage: 'لینک اینستاگرام وارد کنید (instagram.com/reel/… یا /p/…).',
};

const FACEBOOK_CFG: PlatformConfig = {
  id: 'facebook',
  title: 'فیسبوک',
  subtitle: 'دانلود ویدیوهای عمومی فیسبوک',
  hint: 'https://www.facebook.com/watch/?v=…',
  icon: 'facebook',
  colors: ['#1F6BFF', '#2AB3FF'],
  accent: Pal.BLUE,
  hosts: ['facebook.com', 'fb.watch', 'fb.com'],
  options: ['ویدیو', 'فقط صدا MP3'],
  heights: [100000, 0],
  wrongLinkMessage: 'لینک فیسبوک وارد کنید (facebook.com یا fb.watch).',
};

function hostMatches(host: string, domains: string[]): boolean {
  const h = host.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}

export const App: React.FC = () => {
  const [showSplash, setShowSplash] = useState(true);
  const [tab, setTab] = useState(0);
  const [prevTab, setPrevTab] = useState(0);
  const [sharedByTab, setSharedByTab] = useState<Record<number, string>>({});

  useEffect(() => {
    window.__onNativeDownloadEvent = (payload: string) => {
      window.dispatchEvent(new CustomEvent('suno-native-download', { detail: payload }));
    };
    return () => { window.__onNativeDownloadEvent = undefined; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedText = params.get('url') || params.get('text');
    if (!sharedText) return;
    const url = extractUrl(sharedText);
    try {
      const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.toLowerCase();
      let idx = -1;
      if (hostMatches(host, ['suno.com', 'suno.ai'])) idx = 0;
      else if (hostMatches(host, ['youtube.com', 'youtu.be'])) idx = 1;
      else if (hostMatches(host, ['instagram.com', 'instagr.am'])) idx = 2;
      else if (hostMatches(host, ['facebook.com', 'fb.watch', 'fb.com'])) idx = 3;
      if (idx >= 0) {
        setShowSplash(false);
        setTab(idx);
        setSharedByTab((prev) => ({ ...prev, [idx]: url }));
      }
    } catch {
      // ignore invalid shared URL
    }
  }, []);

  const selectTab = (next: number) => {
    if (next === tab) return;
    setPrevTab(tab);
    setTab(next);
  };

  const slideAnim = tab < prevTab ? 'screenSlideLtr 220ms ease-out' : 'screenSlideRtl 220ms ease-out';

  return (
    <div
      dir="rtl"
      className="flex h-full w-full items-center justify-center"
      style={{ backgroundColor: '#050410' }}
    >
      <div
        className="relative flex h-full w-full max-w-[480px] flex-col overflow-hidden sm:my-4 sm:h-[min(860px,calc(100vh-32px))] sm:rounded-[28px] sm:border sm:shadow-2xl"
        style={{ backgroundColor: Pal.BG, borderColor: Pal.STROKE }}
      >
        {showSplash ? (
          <SplashIntro onDone={() => setShowSplash(false)} />
        ) : (
          <>
            <main className="relative min-h-0 flex-1 overflow-y-auto">
              <div
                style={{
                  display: tab === 0 ? 'block' : 'none',
                  animation: tab === 0 ? slideAnim : undefined,
                }}
              >
                <SunoScreen sharedUrl={sharedByTab[0]} />
              </div>
              <div
                style={{
                  display: tab === 1 ? 'block' : 'none',
                  animation: tab === 1 ? slideAnim : undefined,
                }}
              >
                <PlatformScreen cfg={YOUTUBE_CFG} sharedUrl={sharedByTab[1]} />
              </div>
              <div
                style={{
                  display: tab === 2 ? 'block' : 'none',
                  animation: tab === 2 ? slideAnim : undefined,
                }}
              >
                <PlatformScreen cfg={INSTAGRAM_CFG} sharedUrl={sharedByTab[2]} />
              </div>
              <div
                style={{
                  display: tab === 3 ? 'block' : 'none',
                  animation: tab === 3 ? slideAnim : undefined,
                }}
              >
                <PlatformScreen cfg={FACEBOOK_CFG} sharedUrl={sharedByTab[3]} />
              </div>
              <div
                style={{
                  display: tab === 4 ? 'block' : 'none',
                  animation: tab === 4 ? slideAnim : undefined,
                }}
              >
                <ConverterScreen />
              </div>
            </main>

            <NavBar items={NAV_ITEMS} selected={tab} onSelect={selectTab} />
          </>
        )}
      </div>
    </div>
  );
};

export default App;
