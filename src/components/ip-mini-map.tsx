'use client';

import {useTranslator} from './language';
import { ExternalLink, MapPin } from 'lucide-react';
import { useState } from 'react';

export function IpMiniMap({ lat, lon, label }: { lat: number | null; lon: number | null; label: string }) {
  const tr=useTranslator();
  const [show, setShow] = useState(false);
  if (lat === null || lon === null) return null;
  const delta = 0.08;
  const bbox = `${(lon - delta).toFixed(4)},${(lat - delta * 0.65).toFixed(4)},${(lon + delta).toFixed(4)},${(lat + delta * 0.65).toFixed(4)}`;
  const embedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${lat.toFixed(5)},${lon.toFixed(5)}`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=11/${lat.toFixed(5)}/${lon.toFixed(5)}`;

  return (
    <div className="mini-map-box">
      <div className="mini-map-head">
        <span><MapPin size={14} aria-hidden="true" /> {tr(label || 'Координати IP')} ({lat.toFixed(4)}, {lon.toFixed(4)})</span>
        <a href={osmUrl} target="_blank" rel="noreferrer" className="inline-button">
          OpenStreetMap <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
      {show ? <iframe
        title={tr(`Карта розташування ${label}`)}
        src={embedUrl}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="mini-map-frame"
      /> : <div className="mini-map-placeholder"><button className="button" onClick={() => setShow(true)}>{tr("Завантажити мапу OpenStreetMap")}</button></div>}
    </div>
  );
}
