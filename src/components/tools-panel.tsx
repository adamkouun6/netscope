'use client';

import {addressKind} from '@/lib/privacy-address';
import type {ClientDeviceInfo} from '@/lib/client';
import {translate,useTranslator} from './language';
import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Globe2, Network, Radar, Search, ShieldCheck } from 'lucide-react';
import {
  DNS_TYPES,
  type DnsPropagationResult,
  type DnsResult,
  type NetworkResult,
  type WhoisResult,
} from '@/lib/contracts';
import { api, displayDate, post, userMessage } from '@/lib/client';
import { Busy, Card, IconBox, Notice } from './ui';

import {modes,toolAvailable,type ToolMode} from './topics';
type Options = { node: string; commonPorts: { port: number; service: string }[]; stun: string | null; dnsProbe: boolean };

function useOptions() {
  const [data, setData] = useState<Options | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Options>('options')
      .then((value) => { if (active) setData(value); })
      .catch((failure) => { if (active) setError(userMessage(failure)); });
    return () => { active = false; };
  }, []);
  return { data, error };
}

type PrivacyInfo={addresses:(string|null)[];location:string;device:ClientDeviceInfo|null;loading:boolean};

export default function ToolsPanel({ diagnostics, internetdb = false, mode, onMode, publicAddress, privacy }: { privacy:PrivacyInfo; diagnostics:boolean; internetdb?:boolean;mode: ToolMode; onMode: (mode: ToolMode) => void; publicAddress: string | null }) {
  const tr=useTranslator();
  if(mode==='privacy')return <PrivacyTools info={privacy}/>;
  return <>
    <div className="hero">
      <div>
        <h1>{tr(modes.find(item=>item.id===mode)!.label)}</h1>
        {diagnostics&&<p>{tr("Активні перевірки доступні лише для погоджених цілей.")}</p>}
      </div>
    </div>
    <div className="segment" aria-label={tr("Тип інструмента")}>
      {modes.filter(item=>item.id===mode||toolAvailable(item.id,{diagnostics,internetdb})).map(({ id, label, icon: Icon }) => (
        <button key={id} aria-pressed={mode === id} onClick={() => onMode(id)}>
          <Icon size={16} /> {tr(label)}
        </button>
      ))}
    </div>
    {internetdb&&mode==='ports'&&<Exposure />}
    {!toolAvailable(mode,{diagnostics,internetdb})&&<Notice>{tr('На цьому сервері активні перевірки не налаштовані.')}</Notice>}
    {diagnostics&&mode === 'ports' && <PortScanner publicAddress={publicAddress} />}
    {diagnostics&&mode === 'ping' && <PingAndTrace />}
    {mode === 'dns' && <DnsAndPropagation />}

  </>;
}

type ExposureResult = { ip: string; found: boolean; ports: number[]; hostnames: string[]; tags: string[]; vulns: string[]; observedAt: string };

/** Passive view of the visitor's own IP from Shodan InternetDB. Runs only after an explicit click. */
function Exposure() {
  const tr=useTranslator();
  const en=tr===translate;
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<ExposureResult|null>(null);
  async function check(){
    setLoading(true);setError('');setResult(null);
    try{setResult(await api<ExposureResult>('exposure',post()))}
    catch(failure){setError(userMessage(failure))}
    finally{setLoading(false)}
  }
  return <Card className="detail-card">
    <div className="card-title"><IconBox icon={Radar}/><h2>{en?'What the internet sees on your address':'Що бачить інтернет на вашій адресі'}</h2></div>
    <p className="muted">{en
      ? 'Open ports, host names and known vulnerabilities that Shodan found on your public IP. NetScope does not scan anything itself. Your IP is sent to Shodan (USA) only when you press the button; the data is updated weekly.'
      : 'Відкриті порти, імена хостів і відомі вразливості, які Shodan знайшов на вашій публічній IP-адресі. NetScope сам нічого не сканує. IP-адреса надсилається до Shodan (США) лише після натискання кнопки; дані оновлюються щотижня.'}</p>
    <div className="tele-row"><button className="button primary" disabled={loading} onClick={()=>void check()}>{loading?(en?'Checking…':'Перевіряємо…'):(en?'Check with Shodan InternetDB':'Перевірити через Shodan InternetDB')}</button></div>
    {loading&&<Busy label={en?'Asking Shodan…':'Запитуємо Shodan…'}/>}
    {error&&<Notice error>{tr(error)}</Notice>}
    {result&&(!result.found||(!result.ports.length&&!result.vulns.length)
      ? <Notice>{en?`Shodan sees no open ports on ${result.ip}.`:`Shodan не бачить відкритих портів на ${result.ip}.`}{result.ip.includes(':')?(en?' Coverage of IPv6 addresses is limited.':' Покриття IPv6-адрес обмежене.'):''}</Notice>
      : result&&<>
        <p className="result-meta">{result.ip} · {displayDate(result.observedAt)}</p>
        <dl className="facts-list">
          <div><dt>{en?'Open ports':'Відкриті порти'}</dt><dd>{result.ports.join(', ')||'—'}</dd></div>
          {result.hostnames.length>0&&<div><dt>{en?'Host names':'Імена хостів'}</dt><dd>{result.hostnames.join(', ')}</dd></div>}
          {result.tags.length>0&&<div><dt>{en?'Tags':'Позначки'}</dt><dd>{result.tags.join(', ')}</dd></div>}
          <div><dt>{en?'Known vulnerabilities (CVE)':'Відомі вразливості (CVE)'}</dt><dd>{result.vulns.length?result.vulns.map((v,i)=><span key={v}>{i?', ':''}<a href={'https://nvd.nist.gov/vuln/detail/'+v} target="_blank" rel="noreferrer">{v}</a></span>):'—'}</dd></div>
        </dl>
        {result.vulns.length>0&&<Notice>{en?'Shodan matches CVEs by software version; a listed vulnerability may already be patched. Check the device or service on that port.':'Shodan зіставляє CVE за версією програми, тож вразливість може бути вже виправлена. Перевірте пристрій або службу на цьому порту.'}</Notice>}
      </>)}
    <p className="muted"><small>{en?'Data':'Дані'}: <a href="https://internetdb.shodan.io/" target="_blank" rel="noreferrer">Shodan InternetDB</a></small></p>
  </Card>;
}

function PortScanner({ publicAddress }: { publicAddress: string | null }) {
  const tr=useTranslator();
  const { data } = useOptions();
  const [scope, setScope] = useState<'self' | 'host'>('self');
  const [host, setHost] = useState('');
  const [customPort, setCustomPort] = useState('443');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<NetworkResult | null>(null);

  async function runSelfPreset() {
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await api<NetworkResult>('network', post({ kind: 'ports-self' }));
      setResult(res);
    } catch (failure) {
      setError(userMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  async function submitSingle(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);
    const portNum = Number(customPort);
    try {
      const payload = scope === 'self'
        ? { kind: 'ports-self', ports: [portNum] }
        : { kind: 'ports', target: host, ports: [portNum] };
      setResult(await api<NetworkResult>('network', post(payload)));
    } catch (failure) {
      setError(userMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  const statusText = { open: 'Відкритий', closed: 'Закритий', timeout: 'Фільтрується (таймаут)', unavailable: 'Недоступний' };

  return (
    <Card className="detail-card">
      <div className="card-title"><IconBox icon={Radar} /><h2>{tr("Перевірка відкритих портів (Port Scanner)")}</h2></div>
      <p className="muted" style={{ marginTop: 8 }}>
        {tr("Перевірте, чи відкриті порти на вашому публічному IP (")}{tr(publicAddress || 'невизначено')}{tr(") або перевірте конкретний TCP-порт на зовнішньому сервері.")}
      </p>

      <div className="segment" style={{ marginTop: 14 }}>
        <button type="button" aria-pressed={scope === 'self'} onClick={() => setScope('self')}>{tr("Мій IP (")}{tr(publicAddress || '—')})</button>
        <button type="button" aria-pressed={scope === 'host'} onClick={() => setScope('host')}>{tr("Зовнішній хост / IP")}</button>
      </div>

      {scope === 'self' && (
        <div style={{ marginBottom: 14 }}>
          <button type="button" className="button primary" disabled={loading || !publicAddress} onClick={() => void runSelfPreset()}>
            <Radar size={16} /> {tr("Сканувати")} {tr(data?.commonPorts.length || 16)} {tr("популярних портів на моєму IP")}
          </button>
        </div>
      )}

      <form className="tool-form" onSubmit={(e) => void submitSingle(e)}>
        {scope === 'host' && (
          <label>
            {tr("Публічний домен або IP")}
            <input required value={host} onChange={(e) => setHost(e.target.value)} placeholder={tr("example.org або 1.1.1.1")} spellCheck={false} />
          </label>
        )}
        <label>
          {tr("Номер TCP-порту (1–65535)")}
          <input required type="number" min={1} max={65535} value={customPort} onChange={(e) => setCustomPort(e.target.value)} />
        </label>
        <button className="button" disabled={loading || (scope === 'self' && !publicAddress)}>
          <ArrowRight size={16} /> {tr("Перевірити порт")}
        </button>
      </form>

      {loading && <Busy label={tr("Перевіряємо TCP-з’єднання…")} />}
      {error && <Notice error>{tr(error)}</Notice>}

      {result && result.kind === 'ports' && (
        <div className="tool-result">
          <p className="result-meta"><strong>{tr(result.target)}</strong> ({tr(result.resolvedIp)}) · {tr(result.node)} · {displayDate(result.observedAt)}</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{tr("Порт")}</th><th>{tr("Сервіс")}</th><th>{tr("Стан")}</th><th>{tr("Час відгуку")}</th></tr></thead>
              <tbody>
                {result.items.map((item) => (
                  <tr key={item.port}>
                    <td><code>{tr(item.port)}</code></td>
                    <td>{tr(item.service)}</td>
                    <td>
                      <span className={`badge ${item.status === 'open' ? 'badge-ok' : item.status === 'closed' ? 'badge-warn' : 'badge-danger'}`}>
                        {tr(statusText[item.status])}
                      </span>
                    </td>
                    <td>{tr(item.ms != null ? `${item.ms} мс` : '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

function PingAndTrace() {
  const tr=useTranslator();
  const [target, setTarget] = useState('1.1.1.1');
  const [kind, setKind] = useState<'ping' | 'trace'>('ping');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<NetworkResult | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);
    try {
      setResult(await api<NetworkResult>('network', post({ kind, target })));
    } catch (failure) {
      setError(userMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="detail-card">
      <div className="card-title"><IconBox icon={Network} color="blue" /><h2>{tr("Ping та Traceroute до погодженого вузла")}</h2></div>
      <form className="tool-form" onSubmit={(e) => void submit(e)}>
        <label>
          {tr("Домен або публічний IP")}
          <input required value={target} onChange={(e) => setTarget(e.target.value)} placeholder={tr("cloudflare.com або 8.8.8.8")} spellCheck={false} />
        </label>
        <label>
          {tr("Інструмент")}
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="ping">{tr("ICMP Ping (4 пакети)")}</option>
            <option value="trace">{tr("Traceroute (маршрут)")}</option>
          </select>
        </label>
        <button className="button primary" disabled={loading}><ArrowRight size={16} /> {tr("Запустити")}</button>
      </form>

      {loading && <Busy label={tr(kind === 'ping' ? 'Надсилаємо ICMP-пакети…' : 'Будуємо маршрут до вузла (до 20 с)…')} />}
      {error && <Notice error>{tr(error)}</Notice>}

      {result && result.kind === 'ping' && (
        <div className="tool-result">
          <p className="result-meta"><strong>{tr(result.target)}</strong> ({tr(result.resolvedIp)}) · {tr(result.node)} · {displayDate(result.observedAt)}</p>
          <div className="ping-stats">
            <div><span>{tr("Отримано")}</span><strong>{tr(result.received)} / {tr(result.sent)}</strong></div>
            <div><span>{tr("Втрати")}</span><strong>{tr(result.lossPercent)}%</strong></div>
            <div><span>{tr("Мін / Медіана / Макс")}</span><strong>{tr(result.min != null ? `${result.min.toFixed(1)} / ${result.median?.toFixed(1)} / ${result.max?.toFixed(1)} мс` : '—')}</strong></div>
            <div><span>{tr("Середнє / Джитер")}</span><strong>{tr(result.avg != null ? `${result.avg.toFixed(1)} мс${result.jitter != null ? ` (±${result.jitter.toFixed(1)})` : ''}` : '—')}</strong></div>
          </div>
          {result.samples.length > 0 && (
            <div className="bar-chart">
              {result.samples.map((ms, idx) => {
                const max = Math.max(...result.samples, 1);
                return (
                  <div key={idx} className="bar-row">
                    <span>{tr("Пакет #")}{tr(idx + 1)}</span>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(8, (ms / max) * 100)}%` }} /></div>
                    <code>{ms.toFixed(1)} {tr("мс")}</code>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {result && result.kind === 'trace' && (
        <div className="tool-result">
          <p className="result-meta"><strong>{tr(result.target)}</strong> ({tr(result.resolvedIp)}) · {tr(result.node)} · {displayDate(result.observedAt)}</p>
          {result.hops.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>{tr("IP-адреса")}</th><th>PTR (Hostname)</th><th>{tr("Затримка")}</th><th>{tr("ASN / Мережа")}</th></tr></thead>
                <tbody>
                  {result.hops.map((hop) => (
                    <tr key={hop.number}>
                      <td>{tr(hop.number)}</td>
                      <td><code>{tr(hop.address || '* * *')}</code></td>
                      <td><code className="small-code">{tr(hop.ptr || '—')}</code></td>
                      <td>{tr(hop.ms != null ? `${hop.ms.toFixed(1)} мс` : '—')}</td>
                      <td>{tr(hop.asn ? `AS${hop.asn}${hop.org ? ` · ${hop.org}` : ''}` : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Notice>{tr("Маршрут не повернув придатних даних.")}</Notice>}
        </div>
      )}
    </Card>
  );
}

function DnsAndPropagation() {
  const tr=useTranslator();
  const [domain, setDomain] = useState('');
  const [mode, setMode] = useState<'dns' | 'propagation' | 'whois'>('dns');
  const [record, setRecord] = useState('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dnsData, setDnsData] = useState<DnsResult | null>(null);
  const [propData, setPropData] = useState<DnsPropagationResult | null>(null);
  const [whoisData, setWhoisData] = useState<WhoisResult | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setDnsData(null);
    setPropData(null);
    setWhoisData(null);
    try {
      if (mode === 'dns') {
        setDnsData(await api<DnsResult>(`dns?${new URLSearchParams({ name: domain, type: record })}`));
      } else if (mode === 'propagation') {
        const type = record === 'ALL' ? 'A' : record;
        setPropData(await api<DnsPropagationResult>(`dns-propagation?${new URLSearchParams({ name: domain, type })}`));
      } else {
        setWhoisData(await api<WhoisResult>(`whois?${new URLSearchParams({ name: domain })}`));
      }
    } catch (failure) {
      setError(userMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="detail-card">
      <div className="card-title"><IconBox icon={Globe2} color="violet" /><h2>{tr("DNS-записи, пропагація та WHOIS (Домен / IP / ASN)")}</h2></div>
      <form className="tool-form" onSubmit={(e) => void submit(e)}>
        <label>
          {tr(mode === 'whois' ? 'Домен, IP або ASN (наприклад, AS13335)' : 'Доменне ім’я')}
          <input required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder={tr(mode === 'whois' ? 'ukr.net, 1.1.1.1 або AS13335' : 'example.org')} autoCapitalize="none" spellCheck={false} />
        </label>
        <label>
          {tr("Режим")}
          <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="dns">{tr("DNS-записи (13 типів)")}</option>
            <option value="propagation">{tr("DNS-пропагація (4 резолвери)")}</option>
            <option value="whois">{tr("WHOIS / RDAP (Домен / IP / ASN)")}</option>
          </select>
        </label>
        {mode !== 'whois' && (
          <label>
            {tr("Тип запису")}
            <select value={record} onChange={(e) => setRecord(e.target.value)}>
              {mode === 'dns' && <option value="ALL">{tr("Основні (8 типів)")}</option>}
              {DNS_TYPES.map((type) => <option key={type} value={type}>{tr(type)}</option>)}
            </select>
          </label>
        )}
        <button className="button primary" disabled={loading}><Search size={16} /> {tr("Перевірити")}</button>
      </form>

      {loading && <Busy label={tr("Виконуємо запит…")} />}
      {error && <Notice error>{tr(error)}</Notice>}

      {dnsData && (
        <div className="tool-result">
          <p className="result-meta"><strong>{tr(dnsData.domain)}</strong> · {tr(dnsData.source)} · {displayDate(dnsData.observedAt)}</p>
          <div className="result-list">
            {dnsData.queries.map((query) => (
              <div key={query.type}>
                <div className="record-head"><strong>{tr(query.type)}</strong><span>{tr(query.status)}</span><span>DNSSEC: {tr(query.dnssec)}</span></div>
                {query.records.length ? query.records.map((row, index) => (
                  <code key={`${row.name}-${index}`}>{row.data}<small>{tr(row.ttl == null ? '' : ` · TTL ${row.ttl} с`)}</small></code>
                )) : <small>{tr("Записи цього типу відсутні.")}</small>}
              </div>
            ))}
          </div>
        </div>
      )}

      {propData && (
        <div className="tool-result">
          <p className="result-meta">
            <strong>{tr(propData.domain)}</strong> ({tr(propData.type)}) ·{' '}
            <span className={`badge ${propData.consistent ? 'badge-ok' : 'badge-warn'}`}>
              {tr(propData.consistent ? 'Записи узгоджені на всіх резолверах' : 'Виявлено відмінності або затримки')}
            </span>
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{tr("Резолвер")}</th><th>IP</th><th>{tr("Статус")}</th><th>{tr("Час")}</th><th>{tr("Відповідь")}</th></tr></thead>
              <tbody>
                {propData.results.map((r) => (
                  <tr key={r.ip}>
                    <td><strong>{tr(r.resolver)}</strong></td>
                    <td><code>{tr(r.ip)}</code></td>
                    <td>{tr(r.status)}</td>
                    <td>{tr(r.ms)} {tr("мс")}</td>
                    <td style={{ whiteSpace: 'normal' }}><code className="small-code">{r.records.join(', ') || '—'}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {whoisData && (
        <div className="tool-result">
          <p className="result-meta"><strong>{tr(whoisData.query)}</strong> ({tr(whoisData.kind.toUpperCase())}) · {tr(whoisData.source)}</p>
          <dl className="facts-list">
            {whoisData.registrar && <div><dt>{tr("Реєстратор")}</dt><dd>{tr(whoisData.registrar)}</dd></div>}
            {whoisData.created && <div><dt>{tr("Створено")}</dt><dd>{displayDate(whoisData.created)}</dd></div>}
            {whoisData.expires && <div><dt>{tr("Діє до")}</dt><dd>{displayDate(whoisData.expires)}</dd></div>}
            {whoisData.network?.cidr && <div><dt>CIDR</dt><dd><code>{tr(whoisData.network.cidr)}</code></dd></div>}
            {whoisData.network?.name && <div><dt>{tr("Мережа")}</dt><dd>{tr(whoisData.network.name)}</dd></div>}
            {whoisData.network?.organization && <div><dt>{tr("Організація")}</dt><dd>{tr(whoisData.network.organization)}</dd></div>}
            {whoisData.network?.abuseEmail && <div><dt>Abuse</dt><dd><code>{tr(whoisData.network.abuseEmail)}</code></dd></div>}
            {whoisData.nameservers.length > 0 && <div><dt>NS</dt><dd><code>{tr(whoisData.nameservers.join(', '))}</code></dd></div>}
          </dl>
        </div>
      )}
    </Card>
  );
}

async function candidates(stun: string | null) {
  if (typeof RTCPeerConnection === 'undefined') throw new Error('Цей браузер не підтримує WebRTC.');
  const peer = new RTCPeerConnection({ iceServers: stun ? [{ urls: stun }] : [] });
  const values = new Map<string, string>();
  let timer: number | undefined;
  try {
    peer.createDataChannel('netscope');
    const collected = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, 3600);
      peer.onicecandidate = ({ candidate }) => {
        if (!candidate) { resolve(); return; }
        const address = candidate.address ?? candidate.candidate.split(' ')[4];
        if (address) values.set(address, candidate.type || 'unknown');
      };
    });
    await peer.setLocalDescription(await peer.createOffer());
    await collected;
    return [...values].map(([address, type]) => ({ address, type }));
  } finally { window.clearTimeout(timer); peer.close(); }
}

function PrivacyTools({info}: {info:PrivacyInfo}) {
  const tr=useTranslator();
  const { data, error: loadError } = useOptions();
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [webrtc, setWebrtc] = useState<Awaited<ReturnType<typeof candidates>> | null>(null);
  const [resolvers, setResolvers] = useState<string[] | null>(null);

  async function check(kind: 'webrtc' | 'dns') {
    setError('');
    setLoading(kind);
    if(kind==='webrtc')setWebrtc(null);else setResolvers(null);
    try {
      if (kind === 'webrtc') {
        setWebrtc(await candidates(data?.stun ?? null));
      } else {
        const challenge = await api<{ id: string; name: string }>('dns-challenge', post());
        void fetch(`https://${challenge.name}/`, { mode: 'no-cors', signal: AbortSignal.timeout(4600), credentials: 'omit' }).catch(() => {});
        for (let i = 0; i < 4; i++) {
          await new Promise((resolve) => setTimeout(resolve, 950));
          const response = await api<{ resolvers: string[] }>(`dns-observation?id=${encodeURIComponent(challenge.id)}`);
          if(i===3 || (i>=2 && response.resolvers.length))setResolvers(response.resolvers);
          if (response.resolvers.length && i >= 2) break;
        }
      }
    } catch { setError(kind); }
    finally { setLoading(''); }
  }

  const t=(uk:string,en:string)=>tr===translate?en:uk;
  const {addresses,location,device}=info;
  const pending=info.loading?'…':t('Не вдалося визначити','Unavailable');
  const facts=[
    [t('Публічна IP-адреса','Public IP address'),addresses[0]||pending],
    [t('Приблизне розташування за IP','Approximate location from IP'),location||pending],
    [t('Браузер і система','Browser and operating system'),device?tr(device.browser)+' · '+tr(device.os):'…'],
    [t('Мова й часовий пояс','Language and time zone'),device?[device.languages[0],device.timezone].filter(Boolean).join(' · '):'…']
  ];
  const labels={
    masked:t('Браузер приховав локальну IP-адресу','Browser masked the local IP'),
    local:t('Внутрішня або службова адреса','Local or special-use address'),
    same:t('Збігається з IP, який бачить NetScope','Matches an IP seen by NetScope'),
    other:t('Публічна IP-адреса','Public IP address'),
    unknown:t('Тип адреси невідомий','Unknown address type')
  };
  const rows=webrtc?.map(({address,type})=>({address,kind:addressKind(address,addresses),type}));
  const other=rows?.some(r=>r.kind==='other'&&r.type!=='relay');
  const summary=!addresses.some(Boolean)
    ?t('Немає публічної IP-адреси для порівняння.','No public IP is available for comparison.')
    :other?t('Браузер показав іншу публічну IP-адресу. Якщо ви користуєтеся VPN, перевірте, чи належить вона вашому VPN. Різниця можлива і через IPv4 та IPv6.','Your browser showed a different public IP. If you use a VPN, check whether it belongs to your VPN. IPv4 and IPv6 can also explain a difference.')
    :rows?.some(r=>r.kind==='same')?t('Публічна адреса збігається. Інших публічних IP у цьому тесті не виявлено.','The public IP matches. This test found no other public IPs.')
    :t('Браузер не показав публічної IP-адреси для порівняння. Результат неповний.','The browser provided no public IP to compare. This result is inconclusive.');
  return <div className="privacy-page">
    <div className="hero"><div>
      <h1>{tr('Що бачать сайти про вас?')}</h1>
      <p>{t('Коли ви відкриваєте сайт, він отримує IP-адресу вашого підключення. Браузер також може повідомити, якою системою та мовою ви користуєтесь.','When you open a site, it receives your connection’s IP address. Your browser can also share your operating system and language.')}</p>
    </div></div>
    <Card className="detail-card">
      <h2>{t('Що видно зараз','What’s visible now')}</h2>
      <div data-nosnippet=""><dl className="privacy-facts">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>
      <p className="muted">{t('За IP можна приблизно визначити місто або регіон. Точну домашню адресу так дізнатися не можна. З увімкненим VPN тут зазвичай видно адресу його сервера.','An IP can suggest a city or region, but cannot pinpoint your home address. With a VPN on, you usually see its server’s address here.')}</p>
    </Card>
    <h2 className="privacy-next">{t('Перевірки за вашим вибором','Optional checks')}</h2>
    <p className="muted">{t('Запускайте кожну перевірку окремо. Якщо ви щойно змінили VPN, оновіть сторінку, щоб порівняти актуальні адреси.','Run each check separately. If you just switched VPNs, reload the page to compare current addresses.')}</p>
    {loadError&&<Notice error>{t('Не вдалося завантажити перевірки. Оновіть сторінку.','Could not load the checks. Reload this page.')}</Notice>}
    {!data&&!loadError&&<Busy/>}
    {data&&<div data-nosnippet="" className="privacy-grid">
      <Card className="detail-card">
        <div className="card-title"><IconBox icon={ShieldCheck}/><h2>{t('Чи видно іншу IP-адресу?','Is another IP visible?')}</h2></div>
        <p className="muted">{t('Браузер використовує WebRTC для відеодзвінків. Перевіримо, які адреси він показує сайту, і порівняємо їх із вашою публічною IP-адресою.','Browsers use WebRTC for video calls. We’ll compare the addresses your browser shares with your public IP.')}</p>
        {data.stun&&<p className="muted">{t('Під час тесту вашу IP-адресу побачить сервер','During the test, this server will see your IP')} <code>{data.stun.replace(/^stuns?:/,'')}</code>.</p>}
        <button className="button primary" disabled={!!loading} onClick={()=>void check('webrtc')}>
          {loading==='webrtc'?t('Порівнюємо адреси…','Comparing addresses…'):webrtc?t('Повторити перевірку','Check again'):tr('Перевірити WebRTC')}
        </button>
        {error==='webrtc'&&<Notice error>{t('Перевірка не вдалася. Браузер або мережа можуть обмежувати WebRTC.','Check failed. Your browser or network may restrict WebRTC.')}</Notice>}
        <div aria-live="polite">{rows&&<div className="tool-result">
          <p>{summary}</p>
          {!!rows.length&&<details><summary>{t('Адреси браузера','Browser addresses')} ({rows.length})</summary>
            {rows.map(r=><p key={r.address}><code>{r.address}</code><br/><small>{r.type==='relay'?t('Сервер-посередник','Relay server'):labels[r.kind]}</small></p>)}
          </details>}
        </div>}</div>
      </Card>
      <Card className="detail-card">
        <div className="card-title"><IconBox icon={Globe2} color="blue"/><h2>{t('Хто обробляє запити DNS?','Who handles DNS requests?')}</h2></div>
        <p className="muted">{t('DNS-сервер знаходить IP-адресу сайту за його назвою. Він може бачити, які домени ви запитуєте.','A DNS server looks up a site’s IP address by name. It can see which domains you request.')}</p>
        {data.dnsProbe?<><p className="muted">{t('Браузер запитає адресу тестового домену. Ми покажемо, які DNS-сервери звернулися до нього.','Your browser will look up a test domain. We’ll show which DNS servers contacted it.')}</p>
          <button className="button" disabled={!!loading} onClick={()=>void check('dns')}>
            {loading==='dns'?t('Чекаємо на запит DNS…','Waiting for DNS…'):t('Перевірити DNS','Check DNS')}
          </button></>:<Notice>{t('На цьому сервері тест DNS недоступний. Змінювати налаштування вашого пристрою не потрібно.','DNS testing is unavailable on this server. You don’t need to change your device settings.')}</Notice>}
        {error==='dns'&&<Notice error>{t('Не вдалося отримати відповідь. Спробуйте пізніше.','Could not get a response. Try again later.')}</Notice>}
        <div aria-live="polite">{resolvers&&<div className="tool-result">{resolvers.length?<><strong>{t('Адреси DNS-серверів','DNS server addresses')}</strong>
          {resolvers.map(r=><p key={r}><code>{r}</code></p>)}
          <p className="muted">{t('Ці адреси зазвичай відрізняються від вашої IP. Якщо ви використовуєте VPN, звірте їх із даними свого VPN-сервісу.','These addresses usually differ from your IP. If using a VPN, compare them with your provider’s DNS information.')}</p>
        </>:t('Тестовий домен не отримав запиту. Визначити DNS-сервер не вдалося.','No query reached the test domain. We could not identify your DNS server.')}</div>}</div>
      </Card>
    </div>}
  </div>;
}
