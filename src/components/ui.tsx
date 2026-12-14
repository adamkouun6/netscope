import {useTranslator} from './language';
import type { LucideIcon } from 'lucide-react';
import { AlertCircle, LoaderCircle } from 'lucide-react';

export function IconBox({ icon: Icon, color = 'mint' }: { icon: LucideIcon; color?: 'mint' | 'blue' | 'violet' | 'amber' }) {
  return <span className={`icon-box ${color}`}><Icon size={19} strokeWidth={1.75} aria-hidden="true" /></span>;
}

export function Notice({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <p role={error ? 'alert' : 'status'} className={`notice${error ? ' notice-error' : ''}`}><AlertCircle size={16} aria-hidden="true" /> {children}</p>;
}

export function Busy({ label = 'Завантаження…' }: { label?: string }) {
  const tr=useTranslator();
  return <div className="busy" role="status"><LoaderCircle className="spin" size={17} aria-hidden="true" /> {tr(label)}</div>;
}

export function Card({ children, className = '', style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return <section className={`card ${className}`} style={style}>{children}</section>;
}
