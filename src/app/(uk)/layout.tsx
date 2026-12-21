import type { Metadata, Viewport } from 'next';
import {origin} from '@/lib/site';
import {SiteStats} from '@/components/site-stats';
import '../globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(origin),
  applicationName: 'NetScope',
  title: 'NetScope — мережева діагностика',
  description: 'Перевірка публічної IP-адреси, DNS, швидкості та стану мережі.',
  formatDetection: { telephone: false, address: false, email: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7f8' },
    { media: '(prefers-color-scheme: dark)', color: '#081512' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="uk" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('netscope-theme')==='black'||(location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('preview')==='graphite'))document.documentElement.dataset.theme='black'}catch{}" }} /></head><body>{children}<SiteStats/></body></html>;
}
