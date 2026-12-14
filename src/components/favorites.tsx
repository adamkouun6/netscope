'use client';

import { GripVertical } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslator } from './language';

type Props = {
  items: string[];
  label: (id: string) => string;
  render: (id: string, handle: ReactNode) => ReactNode;
  save: (order: string[]) => void;
};

type Drag = {
  pointer: number;
  start: number;
  target: number;
  y: number;
  panel: HTMLElement;
  rows: HTMLElement[];
  frame: number;
};

export function Favorites({items, label, render, save}: Props) {
  const tr = useTranslator();
  const drag = useRef<Drag | null>(null);
  const [announcement, announce] = useState('');

  function move(start: number, target: number) {
    if (target === start || target < 0 || target >= items.length) return;
    const order = items.slice();
    const [id] = order.splice(start, 1);
    order.splice(target, 0, id);
    save(order);
    announce(label(id) + ' · ' + (target + 1) + ' / ' + items.length);
  }

  function paint(d: Drag) {
    const {panel, rows, y, start} = d;
    const top = panel.querySelector('.side-heading')!.getBoundingClientRect().bottom;
    const bottom = panel.getBoundingClientRect().bottom;
    const step = y < top + 35 ? -8 : y > bottom - 35 ? 8 : 0;
    if (step) panel.scrollTop += step;
    const active = rows[start];
    for (const row of rows) row.style.transform = '';
    const rect = active.getBoundingClientRect();
    const bounds = active.parentElement!.getBoundingClientRect();
    const center = Math.max(bounds.top + rect.height/2, Math.min(bounds.bottom - rect.height/2, y));
    let target = start;
    let distance = Infinity;
    rows.forEach((row,i) => {
      const box = row.getBoundingClientRect();
      const delta = Math.abs(center - box.top - box.height/2);
      if (delta < distance) {
        target = i;
        distance = delta;
      }
    });
    d.target = target;
    rows.forEach((row, i) => {
      const delta = i === start ? center - rect.top - rect.height/2
        : i > start && i <= target ? -rect.height : i < start && i >= target ? rect.height : 0;
      row.style.transform = 'translateY(' + delta + 'px)';
    });
  }

  function finish(commit: boolean) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    for (const row of d.rows) {
      row.style.transform = '';
      row.classList.remove('dragging');
    }
    if (commit) move(d.start, d.target);
  }

  useEffect(() => {
    const cancel = () => finish(false);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [items]);

  return <section className="favorites">
    <h2>{tr('Обране')}</h2>
    <div className="favorite-list">
      {items.map((id, index) => render(id, items.length > 1 && <button
        className="drag-handle" type="button"
        aria-label={tr('Перемістити') + ' · ' + label(id)}
        aria-keyshortcuts="ArrowUp ArrowDown"
        title={tr('Перетягніть або скористайтеся стрілками ↑ ↓')}
        onKeyDown={e => {
          if (e.key === 'Escape') finish(false);
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const handle = e.currentTarget;
          move(index, index + (e.key === 'ArrowUp' ? -1 : 1));
          requestAnimationFrame(() => {
            handle.focus({preventScroll:true});
            handle.scrollIntoView({block:'nearest'});
          });
        }}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary || drag.current) return;
          const handle = e.currentTarget;
          const panel = handle.closest<HTMLElement>('.side-nav')!;
          const rows = Array.from(panel.querySelectorAll<HTMLElement>('.favorite-list > .topic-link'));
          handle.setPointerCapture(e.pointerId);
          rows[index].classList.add('dragging');
          const d = {pointer:e.pointerId, start:index, target:index, y:e.clientY, panel, rows, frame:0};
          drag.current = d;
          const tick = () => {
            if (drag.current !== d) return;
            paint(d);
            d.frame = requestAnimationFrame(tick);
          };
          tick();
        }}
        onPointerMove={e => {if (drag.current?.pointer === e.pointerId) drag.current.y=e.clientY}}
        onPointerUp={e => {
          const d = drag.current;
          if (d?.pointer !== e.pointerId) return;
          d.y=e.clientY;
          paint(d);
          finish(true);
        }}
        onLostPointerCapture={() => finish(false)}
        onPointerCancel={() => finish(false)}
      ><GripVertical size={16}/></button>))}
    </div>
    <span className="sr-only" role="status">{announcement}</span>
  </section>;
}
