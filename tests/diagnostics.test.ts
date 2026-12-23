import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GET, POST } from '../src/app/api/[tool]/route';
import { median } from '../src/lib/contracts';
import { canonicalIp, domainName, publicIp, resolvePublicHost } from '../src/lib/server/base';
import { decodeUtilityOutput, pingSamples, traceHops } from '../src/lib/server/network';
import { evaluatePrivacy, vpnNetwork } from '../src/lib/server/security';
import { allowTransfer, issueSpeedToken, speedBytes } from '../src/lib/server/speed';
import { calculateIpv4Subnet } from '../src/lib/subnet';

const route = (tool: string) => ({ params: Promise.resolve({ tool }) });
const request = (path: string, init?: RequestInit) => new Request(`http://localhost/api/${path}`, init);

test('speed quota follows session across a clock window boundary', async t => {
  let now = 1800000000000 - 100;
  t.mock.method(Date, 'now', () => now);
  const token = issueSpeedToken(request('speed-session'));
  const req = request('download', { headers: { 'x-speed-token': token } });
  for (let i = 0; i < 4; i++) await allowTransfer(req, 'download');
  now += 200;
  await assert.rejects(allowTransfer(req, 'download'), /Ліміт/);
  await allowTransfer(req, 'upload');
});

test('validates domain names, strips http(s) URLs, and converts IDN to ASCII', () => {
  assert.equal(domainName(' Приклад.укр. '), 'xn--80aikifvh.xn--j1amh');
  assert.equal(domainName('https://Example.ORG/path?a=1'), 'example.org');
  for (const host of ['user@example.org', '127.0.0.1', 'a..org', 'x.org:443', 'x.org\\name', 'localhost']) {
    assert.throws(() => domainName(host), { name: 'Error' }, host);
  }
});

test('canonicalizes address families and excludes private and reserved ranges (SSRF)', async () => {
  assert.equal(canonicalIp('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(canonicalIp('fe80::1%lo0'), null);
  for (const address of ['127.1.0.1', '100.64.0.1', '169.254.169.254', '::ffff:10.0.0.1', 'fc00::1', 'ff01::1']) {
    assert.equal(publicIp(address), false, address);
    await assert.rejects(() => resolvePublicHost(address), { name: 'Error' });
  }
  assert.equal(publicIp('1.1.1.1'), true);
  assert.equal(publicIp('2606:4700:4700::1111'), true);
});

test('calculates IPv4 CIDR subnets and IP conversions accurately', () => {
  const info = calculateIpv4Subnet('192.168.10.42/24');
  assert.ok(info);
  assert.equal(info.network, '192.168.10.0');
  assert.equal(info.broadcast, '192.168.10.255');
  assert.equal(info.mask, '255.255.255.0');
  assert.equal(info.wildcard, '0.0.0.255');
  assert.equal(info.firstHost, '192.168.10.1');
  assert.equal(info.lastHost, '192.168.10.254');
  assert.equal(info.usableHosts, 254);
  assert.equal(info.hex, '0xC0A80A2A');
  assert.equal(calculateIpv4Subnet('999.1.1.1/24'), null);
});

test('evaluates privacy risk for Tor, VPN, hosting, and clean residential networks', () => {
  const clean = evaluatePrivacy({ isTor: false, organization: 'Kyivstar PJSC', isp: 'Kyivstar' });
  assert.equal(clean.riskLevel, 'low');
  assert.equal(clean.reasons.length, 0);

  const hosting = evaluatePrivacy({ isTor: false, organization: 'Hetzner Online GmbH' });
  assert.equal(hosting.isHosting, true);
  assert.equal(hosting.riskLevel, 'medium');

  const tor = evaluatePrivacy({ isTor: true, organization: 'Mullvad VPN' });
  assert.equal(tor.isTor, true);
  assert.equal(tor.isVpn, true);
  assert.equal(tor.riskLevel, 'high');
});

test('parses system utility responses and preserves hops with no answer', () => {
  const ping = process.platform === 'win32'
    ? 'Reply from 1.1.1.1: bytes=32 time<1ms TTL=55\nReply from 1.1.1.1: bytes=32 time=3ms TTL=55\nMinimum = 0ms, Maximum = 3ms, Average = 1ms'
    : '64 bytes from 1.1.1.1: icmp_seq=1 ttl=55 time=0.5 ms\n64 bytes from 1.1.1.1: icmp_seq=2 ttl=55 time=3 ms';
  assert.deepEqual(pingSamples(ping), [0.5, 3]);
  assert.equal(median(pingSamples(ping)), 1.75);
  assert.deepEqual(traceHops('traceroute to host\n  1  10.1.0.1  2.000 ms\n  2  * * *\n  3  2606:4700::1111  6.3 ms'), [
    { number: 1, address: '10.1.0.1', ms: 2 },
    { number: 2, address: null, ms: null },
    { number: 3, address: '2606:4700::1111', ms: 6.3 },
  ]);
});

test('parses a localized reply with Cyrillic millisecond units', () => {
  const line = 'Відповідь від 127.0.0.1: час<1мс TTL=128';
  assert.deepEqual(pingSamples(decodeUtilityOutput(Buffer.from(line))), [0.5]);
  if (process.platform === 'win32') {
    const oem = Buffer.concat([Buffer.from('round trip<1'), Buffer.from([0xac, 0xe1]), Buffer.from(' TTL=128')]);
    assert.deepEqual(pingSamples(decodeUtilityOutput(oem)), [0.5]);
  }
});

test('IP route discloses only observed public IPs and disables caching', async () => {
  const response = await GET(request('ip', { headers: { 'x-netdiag-client-ip': '::ffff:127.0.0.1' } }), route('ip'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).ip, null);
});

test('network and DNSBL routes block private targets and SMTP port 25', async () => {
  const privPing = await POST(request('network', { method: 'POST', body: JSON.stringify({ kind: 'ping', target: '127.0.0.1' }) }), route('network'));
  assert.equal(privPing.status, 400);

  const smtpPort = await POST(request('network', { method: 'POST', body: JSON.stringify({ kind: 'ports', target: '1.1.1.1', ports: [25] }) }), route('network'));
  assert.equal(smtpPort.status, 400);

  const privDnsbl = await GET(request('dnsbl?ip=192.168.1.1'), route('dnsbl'));
  assert.equal(privDnsbl.status, 400);
});

test('public hosts outside the configured allowlist cannot start active diagnostics', async () => {
  const target = '8.8.8.8';
  for (const kind of ['ping', 'trace', 'ports']) {
    const result = await POST(request('network', { method: 'POST', body: JSON.stringify({ kind, target, ports: [443] }) }), route('network'));
    assert.equal(result.status, 403);
  }
  assert.equal((await GET(request(`site-inspect?target=${target}`), route('site-inspect'))).status, 403);
  const local = await POST(request('network', { method: 'POST', headers: { 'x-netdiag-client-ip': '127.0.0.1' }, body: '{"kind":"ports-self"}' }), route('network'));
  assert.equal(local.status, 422);
});

test('speed downloads enforce signed, client-bound tokens with bounded multi-stream cap', async t => {
  const previous = {...process.env};
  t.after(()=>{process.env=previous});
  process.env.NET_SCOPE_MODE='local';
  process.env.NETSCOPE_LAB_ENABLED='1';
  const ip = '203.0.113.7';
  const download = (token: string, address = ip) => GET(request('download', { headers: { 'x-netscope-lab':'1', 'x-speed-token': token, 'x-netdiag-client-ip': address } }), route('download'));
  const token = issueSpeedToken(request('speed-session', { headers: { 'x-netdiag-client-ip': ip } }));
  assert.equal((await download(token, '203.0.113.8')).status, 400);
  for (let i = 0; i < 4; i++) {
    const response = await download(token);
    assert.equal(response.status, 200);
    assert.equal((await response.arrayBuffer()).byteLength, speedBytes);
  }
  assert.equal((await download(token)).status, 429);
});

test('a CDN network tagged vpn does not mark each of its addresses as a VPN', () => {
  assert.equal(vpnNetwork(['cdn', 'vpsh', 'vpn', 'anycast']), false);
  assert.equal(vpnNetwork(['vpsh', 'vpn']), true);
  assert.equal(vpnNetwork(['cdn']), false);
  const google = evaluatePrivacy({ isTor: false, mmdbVpn: vpnNetwork(['cdn', 'vpn']), mmdbHosting: true, organization: 'Google LLC', ptr: 'dns.google' });
  assert.equal(google.isVpn, false);
  assert.equal(google.riskLevel, 'medium');
});
