'use client';

import {useTranslator,locale} from './language';
import type {CalculatorId} from './topics';
import { Fragment, useState } from 'react';
import { Calculator, Check, Copy, Cpu, Network, Search } from 'lucide-react';
import type { MacLookupResult } from '@/lib/contracts';
import { api, userMessage } from '@/lib/client';
import { calculateIpv4Subnet } from '@/lib/subnet';
import { Busy, Card, IconBox, Notice } from './ui';

const PORT_REFERENCE = [
  { port: 20, proto: 'TCP', service: 'FTP Data', desc: 'Передача даних FTP' },
  { port: 21, proto: 'TCP', service: 'FTP Control', desc: 'Керування FTP-з’єднанням' },
  { port: 22, proto: 'TCP', service: 'SSH / SFTP', desc: 'Захищений віддалений доступ' },
  { port: 25, proto: 'TCP', service: 'SMTP', desc: 'Відправлення електронної пошти' },
  { port: 53, proto: 'TCP/UDP', service: 'DNS', desc: 'Система доменних імен' },
  { port: 80, proto: 'TCP', service: 'HTTP', desc: 'Незашифрований вебтрафік' },
  { port: 110, proto: 'TCP', service: 'POP3', desc: 'Отримання пошти POP3' },
  { port: 123, proto: 'UDP', service: 'NTP', desc: 'Синхронізація часу' },
  { port: 143, proto: 'TCP', service: 'IMAP', desc: 'Доступ до поштової скриньки' },
  { port: 443, proto: 'TCP/UDP', service: 'HTTPS / QUIC', desc: 'Зашифрований вебтрафік TLS' },
  { port: 445, proto: 'TCP', service: 'SMB', desc: 'Спільний доступ до файлів Windows' },
  { port: 587, proto: 'TCP', service: 'SMTP Submission', desc: 'Надсилання пошти з автентифікацією' },
  { port: 993, proto: 'TCP', service: 'IMAPS', desc: 'Захищений IMAP через TLS' },
  { port: 1194, proto: 'UDP/TCP', service: 'OpenVPN', desc: 'VPN-тунель OpenVPN' },
  { port: 3306, proto: 'TCP', service: 'MySQL / MariaDB', desc: 'Реляційна база даних' },
  { port: 3389, proto: 'TCP/UDP', service: 'RDP', desc: 'Віддалений робочий стіл Windows' },
  { port: 5432, proto: 'TCP', service: 'PostgreSQL', desc: 'СУБД PostgreSQL' },
  { port: 6379, proto: 'TCP', service: 'Redis', desc: 'Сховище ключ-значення Redis' },
  { port: 8080, proto: 'TCP', service: 'HTTP-Alt', desc: 'Альтернативний вебпорт / проксі' },
  { port: 51820, proto: 'UDP', service: 'WireGuard', desc: 'Сучасний VPN-протокол WireGuard' },
];

export default function CalcPanel({ initialIp,section }: { section?:CalculatorId;initialIp: string | null }) {
  const tr=useTranslator();
  const [ipInput, setIpInput] = useState(initialIp && !initialIp.includes(':') ? initialIp : '192.168.1.10');
  const [cidr, setCidr] = useState(24);
  const [macInput, setMacInput] = useState('');
  const [macLoading, setMacLoading] = useState(false);
  const [macError, setMacError] = useState('');
  const [macResult, setMacResult] = useState<MacLookupResult | null>(null);
  const [portFilter, setPortFilter] = useState('');
  const [binCopied, setBinCopied] = useState(false);

  async function copyBinary(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setBinCopied(true);
      setTimeout(() => setBinCopied(false), 1800);
    } catch { /* ignore */ }
  }

  const heroTitle = section === 'subnet'
    ? 'Калькулятор підмереж IPv4 і CIDR'
    : section === 'mac'
      ? 'Виробник пристрою за MAC-адресою'
      : section === 'reference'
        ? 'Довідник мережевих портів'
        : 'Мережеві калькулятори та довідник';
  const heroSubtitle = section === 'subnet'
    ? 'Введіть IPv4-адресу та префікс (наприклад, 192.168.1.10/24), щоб отримати маску, адресу мережі, діапазон хостів і двійковий запис.'
    : section === 'mac'
      ? 'Дізнайтеся, кому зареєстровано префікс MAC-адреси (OUI), та чому для випадкової адреси виробник може не визначитися.'
      : section === 'reference'
        ? 'Знайдіть призначення порту за номером або назвою служби. Порівняйте протоколи TCP і UDP.'
        : 'Розрахунок підмереж IPv4/CIDR, конвертація IP, визначення виробника за MAC-адресою та таблиця портів.';

  const subnet = calculateIpv4Subnet(ipInput, ipInput.includes('/') ? undefined : cidr);

  async function lookupMac(event: React.FormEvent) {
    event.preventDefault();
    setMacLoading(true);
    setMacError('');
    setMacResult(null);
    try {
      setMacResult(await api<MacLookupResult>(`mac?address=${encodeURIComponent(macInput)}`));
    } catch (error) {
      setMacError(userMessage(error));
    } finally {
      setMacLoading(false);
    }
  }

  const filteredPorts = PORT_REFERENCE.filter((row) => {
    const q = portFilter.trim().toLowerCase();
    if (!q) return true;
    return String(row.port).includes(q) || row.service.toLowerCase().includes(q) || tr(row.desc).toLowerCase().includes(q);
  });

  return <>
    <div className="hero">
      <div>
        <h1>{tr(heroTitle)}</h1>
        <p>{tr(heroSubtitle)}</p>
      </div>
    </div>

    <div className="stack-grid">
      {(!section||section==='subnet')&&<Card className="detail-card">
        <div className="card-title"><IconBox icon={Calculator} /><h2>{tr(section==='subnet'?'Параметри підмережі та конвертер IP':'Калькулятор підмереж IPv4 / CIDR та конвертер IP')}</h2></div>
        <div className="tool-form">
          <label>
            {tr("IPv4-адреса (або IP/CIDR)")}
            <input value={ipInput} onChange={(e) => setIpInput(e.target.value)} placeholder="192.168.1.10" spellCheck={false} />
          </label>
          <label>
            {tr("Префікс (CIDR)")}
            <select value={subnet?.cidr ?? cidr} onChange={(e) => {
              const next = Number(e.target.value);
              setCidr(next);
              if (ipInput.includes('/')) setIpInput(ipInput.split('/')[0]);
            }}>
              {Array.from({ length: 33 }, (_, i) => <option key={i} value={i}>/{tr(i)}</option>)}
            </select>
          </label>
        </div>

        {!subnet ? (
          <Notice error>{tr("Введіть коректну IPv4-адресу (наприклад, 192.168.1.10 або 10.0.0.1/22).")}</Notice>
        ) : (
          <div className="two-col-facts">
            <dl className="facts-list">
              <div><dt>{tr("Мережа (CIDR)")}</dt><dd><code>{tr(subnet.network)}/{tr(subnet.cidr)}</code></dd></div>
              <div><dt>{tr("Маска підмережі")}</dt><dd><code>{tr(subnet.mask)}</code></dd></div>
              <div><dt>{tr("Зворотна маска (Wildcard)")}</dt><dd><code>{tr(subnet.wildcard)}</code></dd></div>
              <div><dt>{tr("Широкомовна (Broadcast)")}</dt><dd><code>{tr(subnet.broadcast)}</code></dd></div>
              <div><dt>{tr("Діапазон хостів")}</dt><dd><code>{tr(subnet.firstHost)} – {tr(subnet.lastHost)}</code></dd></div>
              <div><dt>{tr("Усього / Доступно хостів")}</dt><dd>{subnet.totalAddresses.toLocaleString(locale())} / <strong>{subnet.usableHosts.toLocaleString(locale())}</strong></dd></div>
            </dl>
            <dl className="facts-list">
              <div><dt>{tr("Клас / Тип діапазону")}</dt><dd>{tr("Клас")} {tr(subnet.ipClass)} · {tr(subnet.scope)}</dd></div>
              <div><dt>{tr("Десятковий формат (INT)")}</dt><dd><code>{tr(subnet.decimal)}</code></dd></div>
              <div><dt>{tr("Шістнадцятковий (HEX)")}</dt><dd><code>{tr(subnet.hex)}</code></dd></div>
              <div><dt>{tr("Двійковий (BIN)")}</dt><dd className="bin-row"><code className="small-code bin-code">{subnet.binary.split('.').map((octet, i) => <Fragment key={i}>{i > 0 && <>.<wbr/></>}{octet}</Fragment>)}</code> <button type="button" className="button subtle bin-copy" onClick={() => void copyBinary(subnet.binary)} aria-label={tr('Скопіювати BIN')}>{binCopied ? <Check size={14} /> : <Copy size={14} />} {tr(binCopied ? 'Скопійовано' : 'Скопіювати BIN')}</button></dd></div>
              <div><dt>IPv4-mapped IPv6</dt><dd><code>{tr(subnet.ipv6Mapped)}</code></dd></div>
            </dl>
          </div>
        )}
      </Card>}

      {(!section||section==='mac')&&<Card className="detail-card">
        <div className="card-title"><IconBox icon={Cpu} color="blue" /><h2>{tr(section==='mac'?'Пошук за OUI-префіксом':'Виробник за MAC-адресою (OUI Lookup)')}</h2></div>
        <form className="tool-form" onSubmit={(e) => void lookupMac(e)}>
          <label>
            {tr("MAC-адреса або перші 6 символів (OUI)")}
            <input required value={macInput} onChange={(e) => setMacInput(e.target.value)} placeholder={tr("00:1A:2B:3C:4D:5E або F4:5C:89")} spellCheck={false} />
          </label>
          <button className="button primary" disabled={macLoading}><Search size={16} /> {tr("Знайти")}</button>
        </form>
        {macLoading && <Busy label={tr("Шукаємо виробника в базі OUI…")} />}
        {macError && <Notice error>{tr(macError)}</Notice>}
        {macResult && (
          <div className="tool-result">
            <dl className="facts-list">
              <div><dt>{tr("MAC-адреса")}</dt><dd><code>{macResult.mac}</code></dd></div>
              <div><dt>{tr("Префікс OUI")}</dt><dd><code>{macResult.prefix}</code></dd></div>
              <div><dt>{tr("Виробник")}</dt><dd><strong>{tr(macResult.vendor || 'Не знайдено в публічній базі OUI')}</strong></dd></div>
            </dl>
          </div>
        )}
      </Card>}

      {(!section||section==='reference')&&<Card className="detail-card">
        <div className="card-title"><IconBox icon={Network} color="violet" /><h2>{tr(section==='reference'?'Таблиця популярних портів TCP/UDP':'Довідник популярних портів TCP/UDP')}</h2></div>
        <div className="tool-form">
          <label>
            {tr("Фільтр за портом або назвою сервісу")}
            <input value={portFilter} onChange={(e) => setPortFilter(e.target.value)} placeholder="443, SSH, MySQL, VPN…" />
          </label>
        </div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={tr("Таблиця популярних портів TCP/UDP")} style={{ marginTop: 12 }}>
          <table>
            <thead><tr><th>{tr("Порт")}</th><th>{tr("Протокол")}</th><th>{tr("Сервіс")}</th><th>{tr("Призначення")}</th></tr></thead>
            <tbody>
              {filteredPorts.map((row) => (
                <tr key={row.port}>
                  <td><code>{tr(row.port)}</code></td>
                  <td>{tr(row.proto)}</td>
                  <td><strong>{tr(row.service)}</strong></td>
                  <td style={{ whiteSpace: 'normal' }}>{tr(row.desc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>}
    </div>
  </>;
}
