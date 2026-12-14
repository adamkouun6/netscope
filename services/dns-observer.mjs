import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import dns from 'dns-packet';
import { createClient } from 'redis';

const zone = process.env.DNS_PROBE_ZONE?.toLowerCase().replace(/\.$/, '');
const nameserver = process.env.DNS_PROBE_NS?.toLowerCase().replace(/\.$/, '');
const port = Number(process.env.DNS_BIND_PORT || '5353');
const validName = (name) => name && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(name);
if (!validName(zone) || !validName(nameserver) || !process.env.REDIS_URL) throw new Error('Configure DNS_PROBE_ZONE, DNS_PROBE_NS and REDIS_URL.');
const store = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
store.on('error', () => {});
await store.connect();
let writes = 0;

async function observe(id, address) {
  if (!store.isReady || writes >= 16) return;
  writes++;
  try {
    await store.eval(`if redis.call('EXISTS',KEYS[1])==1 and redis.call('SCARD',KEYS[2])<24 then
      redis.call('SADD',KEYS[2],ARGV[1]); redis.call('EXPIRE',KEYS[2],90); end`, {
      keys: [`netdiag:dns:${id}`, `netdiag:dns:seen:${id}`], arguments: [address.replace(/^::ffff:/, '')],
    });
  } catch { /* DNS responses remain available during a storage outage. */ }
  finally { writes--; }
}

const soa = { name: zone, type: 'SOA', ttl: 0, data: { mname: nameserver, rname: `hostmaster.${zone}`, serial: 1, refresh: 600, retry: 120, expire: 3600, minimum: 0 } };

function answer(bytes, address, udp) {
  if (bytes.length < 17 || bytes.length > 512) return null;
  let query;
  try { query = dns.decode(bytes); } catch { return null; }
  if (query.type !== 'query' || query.opcode !== 'QUERY' || query.questions.length !== 1) return null;
  const question = query.questions[0];
  if (question.class !== 'IN') return null;
  const name = question.name.toLowerCase();
  const inside = name === zone || name.endsWith(`.${zone}`);
  const suffix = `.${zone}`;
  const id = name.endsWith(suffix) ? name.slice(0, -suffix.length) : '';
  if (/^[a-f0-9]{32}$/.test(id) && ['A', 'AAAA', 'HTTPS', 'SVCB'].includes(question.type)) void observe(id, address);
  const flags = (query.flags & dns.RECURSION_DESIRED) | (inside ? dns.AUTHORITATIVE_ANSWER : 5);
  const result = { type: 'response', id: query.id, flags, questions: [question], answers: [], authorities: [] };
  if (name === zone && question.type === 'NS') result.answers.push({ name: zone, type: 'NS', ttl: 180, data: nameserver });
  else if (name === zone && question.type === 'SOA') result.answers.push(soa);
  else if (inside) result.flags |= name === zone ? 0 : 3;
  const encoded = dns.encode(result);
  if (udp && encoded.length > bytes.length * 2) return dns.encode({ ...result, flags: flags | dns.TRUNCATED_RESPONSE, answers: [] });
  return encoded;
}

const udp = createSocket('udp4');
udp.on('message', (bytes, source) => {
  const value = answer(bytes, source.address, true);
  if (value) udp.send(value, source.port, source.address, () => {});
});
udp.bind(port, '0.0.0.0');

const tcp = createServer((socket) => {
  socket.setTimeout(2500, () => socket.destroy());
  socket.on('error', () => {});
  let received = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    if (received.length + chunk.length > 514) return socket.destroy();
    received = Buffer.concat([received, chunk]);
    if (received.length < 2) return;
    const length = received.readUInt16BE(0);
    if (length > 512 || length < 17) return socket.destroy();
    if (received.length < length + 2) return;
    const value = answer(received.subarray(2, length + 2), socket.remoteAddress || '', false);
    if (!value) return socket.end();
    const frame = Buffer.alloc(value.length + 2);
    frame.writeUInt16BE(value.length, 0);
    value.copy(frame, 2);
    socket.end(frame);
  });
});
tcp.maxConnections = 48;
tcp.listen(port, '0.0.0.0');

console.log(`DNS observer listening for ${zone}`);
