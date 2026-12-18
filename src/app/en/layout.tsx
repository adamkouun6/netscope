import {EnglishLocale} from '@/components/language';
import type { Metadata } from 'next';
import '../globals.css';

export const metadata: Metadata = {
  title: 'NetScope — мережева діагностика',
  description: 'Перевірка публічної IP-адреси, DNS, швидкості та стану мережі.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('netscope-theme')==='black'||(location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('preview')==='graphite'))document.documentElement.dataset.theme='black'}catch{}" }} /></head><body><EnglishLocale>{children}</EnglishLocale></body></html>;
}
