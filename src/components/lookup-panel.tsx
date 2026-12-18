'use client';

import {translate,useTranslator} from './language';
import { useState } from 'react';
import { FileText, Globe2, Lock, Mail, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { DnsblResult, EmailAuditResult, IpProfile, SiteInspectResult, WhoisResult } from '@/lib/contracts';
import { api, displayDate, dnsblSummary, userMessage } from '@/lib/client';
import { IpMiniMap } from './ip-mini-map';
import { IntelFacts } from './intel-facts';
import { Busy, Card, IconBox, Notice } from './ui';

type LookupBundle = {
  resolved: { input: string; host: string; ip: string; family: 4 | 6; isDomain: boolean; allIps: string[] };
  profile: IpProfile;
};

export default function LookupPanel({ diagnostics, initialQuery = '' }: { diagnostics:boolean; initialQuery?: string }) {
  const tr=useTranslator();
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<LookupBundle | null>(null);
  const [whois, setWhois] = useState<WhoisResult | null>(null);
  const [whoisError, setWhoisError] = useState('');
  const [site, setSite] = useState<SiteInspectResult | null>(null);
  const [siteError, setSiteError] = useState('');
  const [dnsbl, setDnsbl] = useState<DnsblResult | null>(null);
  const [email, setEmail] = useState<EmailAuditResult | null>(null);
  const [showRawWhois, setShowRawWhois] = useState(false);
  const [siteLoading, setSiteLoading] = useState(false);
  const [dnsblLoading, setDnsblLoading] = useState(false);
  const [dnsblError, setDnsblError] = useState('');

  async function executeLookup(rawTarget: string) {
    const target = rawTarget.trim();
    if (!target) return;
    setLoading(true);
    setError('');
    setSummary(null);
    setWhois(null);
    setWhoisError('');
    setSite(null);
    setSiteError('');
    setDnsbl(null);
    setDnsblError('');
    setEmail(null);
    setShowRawWhois(false);

    try {
      const hostRes = await api<LookupBundle>(`ip-lookup?target=${encodeURIComponent(target)}`);
      setSummary(hostRes);

      const tasks: Promise<void>[] = [
        api<WhoisResult>(`whois?name=${encodeURIComponent(hostRes.resolved.host)}`)
          .then(setWhois)
          .catch((e) => setWhoisError(userMessage(e))),
      ];

      if (hostRes.resolved.isDomain) {
        tasks.push(
          api<EmailAuditResult>(`email-audit?name=${encodeURIComponent(hostRes.resolved.host)}`)
            .then(setEmail)
            .catch(() => {}),
        );
      }

      await Promise.allSettled(tasks);
    } catch (failure) {
      setError(userMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  async function runLookup(event: React.FormEvent) {
    event.preventDefault();
    await executeLookup(query);
  }

  const profile = summary?.profile;
  const locLabel = [profile?.city, profile?.region, profile?.country].filter(Boolean).join(', ');

  async function inspect() {
    if (!summary) return;
    setSiteLoading(true);
    setSiteError('');
    try { setSite(await api<SiteInspectResult>(`site-inspect?target=${encodeURIComponent(summary.resolved.host)}`)); }
    catch (failure) { setSiteError(userMessage(failure)); }
    finally { setSiteLoading(false); }
  }

  async function reputation() {
    if (!summary) return;
    setDnsblLoading(true);
    setDnsblError('');
    try { setDnsbl(await api<DnsblResult>(`dnsbl?ip=${encodeURIComponent(summary.resolved.ip)}`)); }
    catch (failure) { setDnsblError(userMessage(failure)); }
    finally { setDnsblLoading(false); }
  }

  return <>
    <div className="hero">
      <div>
        <h1>{tr("Аналіз IP-адреси або сайту")}</h1>
        <p>{tr("Геолокація, ASN, WHOIS/RDAP та поштові записи. Активні перевірки доступні лише для погоджених цілей.")}</p>
      </div>
    </div>

    <Card className="detail-card" style={{ marginBottom: 15 }}>
      <form className="tool-form" style={{ paddingTop: 0 }} onSubmit={(e) => void runLookup(e)}>
        <label>
          {tr("Введіть IP-адресу або домен (наприклад: 1.1.1.1, google.com, ukr.net)")}
          <input
            required
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("8.8.8.8 або example.org")}
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        <button className="button primary" disabled={loading || siteLoading || dnsblLoading}><Search size={16} /> {tr("Перевірити")}</button>
      </form>
      <div className="chip-row">
        {['1.1.1.1', '8.8.8.8', 'cloudflare.com', 'github.com', 'ukr.net'].map((sample) => (
          <button key={sample} type="button" className="chip-button" disabled={loading} onClick={() => { setQuery(sample); void executeLookup(sample); }}>{tr(sample)}</button>
        ))}
      </div>
      {loading && <Busy label={tr("Збираємо повну статистику (GeoIP, WHOIS, SSL, DNSBL, пошта)…")} />}
      {error && <Notice error>{tr(error)}</Notice>}
    </Card>

    {summary && profile && (
      <div className="stack-grid">
        <Card className="detail-card lookup-summary">
          <div className="tele-row">
            <h2>{tr("Короткий підсумок")} · {summary.resolved.host}</h2>
            <span className="badge badge-ok">{tr(summary.resolved.isDomain ? 'Сайт доступний у DNS' : 'IP визначено')}</span>
          </div>
          <div className="badge-row" style={{ marginTop: 10 }}>
            <span className="badge badge-info">{locLabel || tr('Локація невідома')} · {profile.isp || profile.organization || '—'}</span>
            {summary.resolved.isDomain && (email
              ? <span className={`badge ${email.spf.present && email.dmarc.present ? 'badge-ok' : 'badge-warn'}`}>{tr('Поштовий захист')}: {email.spf.present && email.dmarc.present ? 'SPF + DMARC ✓' : email.spf.present || email.dmarc.present ? 'Частковий' : 'Відсутній'}</span>
              : loading && <span className="badge skeleton-pill">{tr('Поштовий захист')}: …</span>)}
            {dnsbl && <span className={`badge ${dnsbl.listedCount > 0 ? 'badge-danger' : 'badge-ok'}`}>{tr('Репутація IP')}: {dnsblSummary(dnsbl, tr === translate)}</span>}
          </div>
        </Card>
        <div className="segment" aria-label={tr("Додаткові перевірки")}>
          {diagnostics&&summary.resolved.isDomain && <button type="button" disabled={loading || siteLoading} onClick={() => void inspect()}>{tr(siteLoading ? 'Перевіряємо сайт…' : 'Перевірити HTTP і TLS')}</button>}
          {summary.resolved.family === 4 && <button type="button" disabled={loading || dnsblLoading} onClick={() => void reputation()}>{tr(dnsblLoading ? 'Опитуємо бази…' : 'Перевірити DNSBL')}</button>}
        </div>
        {dnsblError && <Notice error>{tr(dnsblError)}</Notice>}
        <Card className="detail-card">
          <div className="card-title"><IconBox icon={Globe2} /><h2>{tr("Досьє хоста:")} {summary.resolved.host}</h2></div>
          <div className="badge-row" style={{ marginTop: 12 }}>
            <span className="badge badge-info">IPv{summary.resolved.family}: {summary.resolved.ip}</span>
            {profile.asn && <span className="badge badge-info">AS{profile.asn}</span>}
            {profile.networkType && <span className={`badge ${profile.privacy.riskLevel === 'high' ? 'badge-danger' : profile.privacy.riskLevel === 'medium' ? 'badge-warn' : 'badge-ok'}`}>{profile.networkType}</span>}
            {dnsbl && (
              <span className={`badge ${dnsbl.listedCount > 0 ? 'badge-danger' : dnsbl.unavailable ? 'badge-warn' : 'badge-ok'}`}>
                {dnsblSummary(dnsbl,tr===translate)}
              </span>
            )}
          </div>

          <div className="two-col-facts">
            <dl className="facts-list">
              <div><dt>{tr("Основний IP")}</dt><dd><code>{summary.resolved.ip}</code></dd></div>
              {summary.resolved.allIps.length > 1 && <div><dt>{tr("Усі IP-адреси")}</dt><dd><code>{summary.resolved.allIps.join(', ')}</code></dd></div>}
              <div><dt>PTR (Hostname)</dt><dd><code>{tr(profile.ptr || 'Відсутній')}</code></dd></div>
              <div><dt>{tr("Провайдер (ISP)")}</dt><dd>{tr(profile.isp || 'Невідомо')}</dd></div>
              <div><dt>{tr("Організація / Хостинг")}</dt><dd>{tr(profile.organization || 'Невідомо')}</dd></div>
              <div><dt>ASN</dt><dd>{tr(profile.asn ? `AS${profile.asn}` : 'Невідомо')}</dd></div>
              <div><dt>{tr("Домен мережі")}</dt><dd>{profile.domain || '—'}</dd></div>
            </dl>
            <dl className="facts-list">
              <div><dt>{tr("Місцезнаходження")}</dt><dd>{tr(locLabel || 'Невідомо')}</dd></div>
              <div><dt>{tr("Код країни / Індекс")}</dt><dd>{tr([profile.countryCode, profile.postal].filter(Boolean).join(' · ') || '—')}</dd></div>
              <div><dt>{tr("Часовий пояс")}</dt><dd>{tr([profile.timezone, profile.utcOffset].filter(Boolean).join(' ') || '—')}</dd></div>
              <div><dt>{tr("Валюта / Тел. код")}</dt><dd>{tr([profile.currency, profile.callingCode].filter(Boolean).join(' · ') || '—')}</dd></div>
              <div><dt>{tr("Координати")}</dt><dd>{profile.lat != null && profile.lon != null ? `${profile.lat.toFixed(4)}, ${profile.lon.toFixed(4)}` : '—'}</dd></div>
              <div><dt>{tr("Джерело геоданих")}</dt><dd>{profile.geoSource?.includes('DB-IP') ? <a className="inline-button" href="https://db-ip.com/">IP Geolocation by DB-IP</a> : profile.geoSource || '—'}</dd></div>
            </dl>
          </div>

          <IntelFacts profile={profile} />
          <IpMiniMap lat={profile.lat} lon={profile.lon} label={tr(locLabel || summary.resolved.ip)} />
        </Card>

        {site && (
          <Card className="detail-card">
            <div className="card-title"><IconBox icon={Lock} color="blue" /><h2>{tr("HTTP-доступність, редиректи та SSL/TLS")}</h2></div>
            <p className="result-meta" style={{ marginTop: 10 }}>
              {tr("Кінцевий URL:")} <strong>{site.finalUrl}</strong> · HTTP {site.httpStatus ?? '—'} · {site.totalMs} {tr("мс")}
            </p>

            {site.redirects.length > 0 && (
              <div className="result-list" style={{ marginBottom: 12 }}>
                {site.redirects.map((step, i) => (
                  <div key={`${step.url}-${i}`}>
                    <div className="record-head"><strong>{tr("Редирект #")}{tr(i + 1)} · HTTP {step.status}</strong><span>{step.ms} {tr("мс")}</span></div>
                    <code>{step.url} → {step.location}</code>
                  </div>
                ))}
              </div>
            )}

            <div className="two-col-facts">
              <dl className="facts-list">
                <div><dt>{tr("Вебсервер")}</dt><dd>{tr(site.server || 'Приховано')}</dd></div>
                <div><dt>Content-Type</dt><dd>{site.contentType || '—'}</dd></div>
                {site.tls ? <>
                  <div><dt>{tr("Протокол TLS / Шифр")}</dt><dd>{site.tls.version || '—'} · {site.tls.cipher || '—'}</dd></div>
                  <div><dt>{tr("Сертифікат видано для")}</dt><dd><code>{site.tls.subject || '—'}</code></dd></div>
                  <div><dt>{tr("Видавець (CA)")}</dt><dd>{site.tls.issuer || '—'}</dd></div>
                  <div><dt>{tr("Діє до")}</dt><dd>{tr(site.tls.validUntil ? `${displayDate(site.tls.validUntil)} (${site.tls.daysRemaining} дн.)` : '—')}</dd></div>
                  <div><dt>{tr("Статус довіри")}</dt><dd>{tr(site.tls.authorized ? 'Валідний та довірений' : site.tls.verificationError || 'Помилка перевірки')}</dd></div>
                  {site.tls.san.length > 0 && <div><dt>{tr("SAN-домени (")}{site.tls.san.length})</dt><dd><code className="small-code">{site.tls.san.slice(0, 8).join(', ')}{site.tls.san.length > 8 ? ` +${site.tls.san.length - 8}` : ''}</code></dd></div>}
                </> : <div><dt>SSL/TLS</dt><dd>{tr("HTTPS-з’єднання недоступне")}</dd></div>}
              </dl>

              <dl className="facts-list">
                {Object.entries(site.securityHeaders).map(([name, value]) => (
                  <div key={name}>
                    <dt>{tr(name)}</dt>
                    <dd>{value ? <code className="small-code">{tr(value.slice(0, 140))}</code> : <span className="muted">{tr("Відсутній")}</span>}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>
        )}
        {siteError && <Notice error>HTTP/SSL: {tr(siteError)}</Notice>}

        {whois && (
          <Card className="detail-card">
            <div className="card-title"><IconBox icon={FileText} color="violet" /><h2>WHOIS / RDAP ({whois.kind.toUpperCase()})</h2></div>
            <p className="result-meta" style={{ marginTop: 10 }}><strong>{whois.query}</strong> · {whois.source} · {displayDate(whois.observedAt)}</p>
            <dl className="facts-list">
              {whois.registrar && <div><dt>{tr("Реєстратор")}</dt><dd>{whois.registrar}</dd></div>}
              {whois.created && <div><dt>{tr("Створено")}</dt><dd>{displayDate(whois.created)}</dd></div>}
              {whois.updated && <div><dt>{tr("Оновлено")}</dt><dd>{displayDate(whois.updated)}</dd></div>}
              {whois.expires && <div><dt>{tr("Діє до")}</dt><dd>{displayDate(whois.expires)}{tr(whois.daysUntilExpiry != null ? ` (залишилось ${whois.daysUntilExpiry} дн.)` : '')}</dd></div>}
              {whois.dnssec && <div><dt>DNSSEC</dt><dd>{whois.dnssec}</dd></div>}
              {whois.network?.cidr && <div><dt>{tr("CIDR-префікс")}</dt><dd><code>{whois.network.cidr}</code></dd></div>}
              {whois.network?.range && <div><dt>{tr("Діапазон IP")}</dt><dd><code>{whois.network.range}</code></dd></div>}
              {whois.network?.name && <div><dt>{tr("Назва мережі (netname)")}</dt><dd><code>{whois.network.name}</code></dd></div>}
              {whois.network?.organization && <div><dt>{tr("Організація")}</dt><dd>{whois.network.organization}</dd></div>}
              {whois.network?.abuseEmail && <div><dt>{tr("Abuse-контакт")}</dt><dd><code>{whois.network.abuseEmail}</code></dd></div>}
              {whois.network?.rir && <div><dt>{tr("Реєстр (RIR)")}</dt><dd>{whois.network.rir}</dd></div>}
              {whois.nameservers.length > 0 && <div><dt>{tr("NS-сервери")}</dt><dd><code>{whois.nameservers.join(', ')}</code></dd></div>}
              {whois.statuses.length > 0 && <div><dt>{tr("Статуси")}</dt><dd>{whois.statuses.join(', ')}</dd></div>}
            </dl>
            {whois.raw && (
              <div style={{ marginTop: 12 }}>
                <button className="button subtle" type="button" onClick={() => setShowRawWhois((v) => !v)}>
                  {tr(showRawWhois ? 'Сховати сирий WHOIS' : 'Показати сирий WHOIS')}
                </button>
                {showRawWhois && <pre className="report-preview" style={{ marginTop: 10 }}>{whois.raw}</pre>}
              </div>
            )}
          </Card>
        )}
        {whoisError && <Notice error>WHOIS: {tr(whoisError)}</Notice>}

        {email && (
          <Card className="detail-card">
            <div className="card-title"><IconBox icon={Mail} color="amber" /><h2>{tr("Поштовий аудит домену (MX / SPF / DMARC)")}</h2></div>
            <div className="badge-row" style={{ marginTop: 12 }}>
              <span className={email.mxStatus==='configured'?'badge badge-ok':email.mxStatus==='null'?'badge':'badge badge-warn'}>MX · {email.mxStatus==='configured'?email.mx.length:tr(({null:'Null MX',invalid:'Помилка MX',missing:'відсутні',unavailable:'Немає даних'})[email.mxStatus])}</span>
              <span className={`badge ${email.spf.present ? 'badge-ok' : 'badge-danger'}`}>SPF: {tr(email.spf.present ? email.spf.policy : 'відсутній')}</span>
              <span className={`badge ${email.dmarc.present ? 'badge-ok' : 'badge-danger'}`}>DMARC: {tr(email.dmarc.present ? email.dmarc.policy : 'відсутній')}</span>
            </div>
            <dl className="facts-list">
              <div><dt>{tr("MX-сервери")}</dt><dd>{email.mxStatus==='configured' ? email.mx.map((m) => `${m.priority} ${m.exchange}`).join(' · ') : tr(({null:'Домен не приймає пошту (Null MX)',invalid:'Некоректна конфігурація MX',missing:'Явні записи MX відсутні',unavailable:'Не вдалося перевірити MX'})[email.mxStatus])}</dd></div>
              <div><dt>{tr("SPF-запис")}</dt><dd>{email.spf.record ? <code className="small-code">{email.spf.record}</code> : 'Відсутній'}</dd></div>
              <div><dt>{tr("DMARC-запис")}</dt><dd>{email.dmarc.record ? <code className="small-code">{email.dmarc.record}</code> : 'Відсутній'}</dd></div>
            </dl>
          </Card>
        )}

        {dnsbl && (
          <Card className="detail-card">
            <div className="card-title">
              <IconBox icon={dnsbl.listedCount > 0 ? ShieldAlert : ShieldCheck} color={dnsbl.listedCount > 0 ? 'amber' : 'mint'} />
              <h2>{tr("Перевірка у спам-базах (DNSBL) ·")} {dnsbl.ip}</h2>
            </div>
            <p className="muted" style={{ marginTop: 8 }}>
              {dnsblSummary(dnsbl,tr===translate)}
            </p>
            <div className="dnsbl-grid">
              {dnsbl.items.map((item) => (
                <div key={item.list} className={`dnsbl-item${item.listed ? ' listed' : !item.available ? ' unavailable' : ''}`}>
                  <code>{tr(item.list)}</code>
                  <span>{tr(item.listed ? `У базі (${item.code})` : item.available ? `Відсутня · ${item.ms} мс` : 'Недоступна')}</span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    )}
  </>;
}
