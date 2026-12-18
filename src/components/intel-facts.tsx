'use client';
import type {IpProfile} from '@/lib/contracts';
import {localized} from '@/lib/site';
import {translate, useTranslator} from './language';

const classes: Record<string, [string, string]> = {
  Eyeball: ['Абонентська мережа', 'Access network'],
  Transit: ['Транзитна мережа', 'Transit network'],
  Content: ['Контент і хостинг', 'Content and hosting'],
};
const tagNames: Record<string, [string, string]> = {
  cdn: ['CDN', 'CDN'], vpsh: ['VPS-хостинг', 'VPS hosting'], vpn: ['VPN-сервіс', 'VPN service'], tor: ['Мережа з вузлами Tor', 'Network with Tor nodes'],
  anycast: ['Anycast', 'Anycast'], ddosm: ['Захист від DDoS', 'DDoS mitigation'], mobile: ['Мобільний оператор', 'Mobile operator'],
  gov: ['Державна мережа', 'Government network'], uni: ['Університет / наука', 'University / research'],
};

/** Network labels from local datasets and the attribution their licences require. */
/** Credit line for the local datasets (licences require it wherever their data is shown). */
export function IntelSources({profile, en}: {profile: IpProfile; en: boolean}) {
  const intel = profile.intel;
  if (!intel) return null;
  const sources = [
    intel.sources.includes('ipinfo') && <a key="ipinfo" href="https://ipinfo.io/">IP address data is powered by IPinfo</a>,
    intel.sources.includes('ipinfo') && <a key="cc" href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>,
    intel.sources.includes('bgp.tools') && <a key="bgp" href={profile.asn ? `https://bgp.tools/as/${profile.asn}` : 'https://bgp.tools/'}>bgp.tools</a>,
    intel.sources.includes('spamhaus') && <a key="drop" href="https://www.spamhaus.org/drop/">Spamhaus DROP</a>,
    intel.sources.includes('tor') && <a key="tor" href="https://check.torproject.org/">Tor Project</a>,
  ].filter(Boolean);
  if (!sources.length) return null;
  return <>{en ? 'Network labels' : 'Позначки мережі'}: {sources.flatMap((s, k) => k ? [' · ', s] : [s])}</>;
}

export function IntelFacts({profile}: {profile: IpProfile}) {
  const tr = useTranslator();
  const en = tr === translate;
  const intel = profile.intel;
  if (!intel) return null;
  const i = +en;
  return <div className="intel-facts">
    <div className="badge-row" style={{marginTop: 12}}>
      {intel.drop && <span className="badge badge-danger">Spamhaus DROP{intel.drop.sblid ? ` · ${intel.drop.sblid}` : ''}</span>}
      {intel.tags.map(tag => <span key={tag} className="badge badge-info">{tagNames[tag]?.[i] ?? tag}</span>)}
      {intel.asClass && <span className="badge badge-info">{classes[intel.asClass]?.[i] ?? intel.asClass}</span>}
      {profile.asn && <a className="badge badge-info" href={localized('/asn/' + profile.asn, en)}>{en ? 'About' : 'Про'} AS{profile.asn} →</a>}
    </div>
    {intel.drop && <p className="muted">{en
      ? `The network ${intel.drop.cidr} is on the Spamhaus DROP list of networks controlled by spammers or cybercriminals.`
      : `Мережа ${intel.drop.cidr} у списку Spamhaus DROP — мережі, які контролюють спамери або кіберзлочинці.`}</p>}
    <p className="muted"><small><IntelSources profile={profile} en={en} /></small></p>
  </div>;
}
