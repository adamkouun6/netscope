// Checks the public site from outside the server and reports changes to Telegram.
const origin = 'https://netscope.org.uk';
const hour = 3600000;
const fresh = (date, hours) => { const age = Date.now() - Date.parse(date); return age >= -60000 && age < hours * hour; };
const page = async r => r.status === 200 && (await r.text()).includes('NetScope') ? '' : 'HTTP ' + r.status;

/** Each check returns an empty string when all is well, or a short reason. */
export const checks = [
  {id: 'ready', name: 'Сервер', url: origin + '/readyz', test: async r => r.status === 200 && (await r.json()).ready === true ? '' : 'HTTP ' + r.status},
  {id: 'home', name: 'Головна', url: origin + '/', test: page},
  {id: 'speed', name: 'Спідтест', url: origin + '/speed', test: page},
  {id: 'www', name: 'Перехід з www', url: 'https://www.netscope.org.uk/privacy?lang=en',
    test: async r => r.status === 308 && r.headers.get('location') === origin + '/privacy?lang=en' ? '' : 'HTTP ' + r.status},
  {id: 'updates', name: 'Оновлення статистики', url: origin + '/analytics/status.json', data: true,
    test: async r => { if (r.status !== 200) return 'HTTP ' + r.status; return fresh((await r.json()).checked, 36) ? '' : 'не оновлювалась понад 36 год'; }},
  {id: 'providers', name: 'Дані провайдерів', url: origin + '/analytics/status.json', data: true,
    test: async r => {
      if (r.status !== 200) return 'HTTP ' + r.status;
      const text = String((await r.json()).providers ?? '');
      return text.includes('попередній зріз') ? 'показано старі дані, ' + (text.match(/HTTP \d{3}/)?.[0] ?? 'джерело недоступне') : '';
    }},
  {id: 'blocklists', name: 'Списки блокування', url: origin + '/blocklists/v1/manifest.bundle.json', data: true,
    test: async r => { if (r.status !== 200) return 'HTTP ' + r.status; return fresh(JSON.parse(atob((await r.json()).manifest)).generatedAt, 72) ? '' : 'не оновлювались понад 72 год'; }}
];

async function runOne(check, fetcher) {
  try {
    const r = await fetcher(check.url, {redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000), headers: {'User-Agent': 'NetScope-Uptime'}});
    return {...check, reason: await check.test(r)};
  } catch (e) {
    return {...check, reason: e?.name === 'TimeoutError' ? 'немає відповіді за 10 с' : 'немає з’єднання або хибна відповідь'};
  }
}

/** A failure counts only when it repeats, so one lost packet or a deploy does not raise an alarm. */
export async function inspect(fetcher = fetch, wait = ms => new Promise(done => setTimeout(done, ms))) {
  const rows = await Promise.all(checks.map(c => runOne(c, fetcher)));
  if (rows.every(r => !r.reason)) return rows;
  await wait(20000);
  return Promise.all(rows.map(r => r.reason ? runOne(r, fetcher) : r));
}

const duration = ms => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? m + ' хв' : m < 2880 ? Math.floor(m / 60) + ' год ' + m % 60 + ' хв' : Math.floor(m / 1440) + ' дн';
};

/** Compares open incidents with fresh results: what to remember and what to send. */
export function compare(open, rows, now) {
  const next = {}, down = [], data = [], up = [], still = [];
  for (const {id, name, reason, data: isData} of rows) {
    const old = open[id];
    if (!reason) { if (old) up.push(`${name} (тривало ${duration(now - old.since)})`); continue; }
    next[id] = {since: old?.since ?? now, told: old?.told ?? now};
    const line = `${name}: ${reason}`;
    if (!old) (isData ? data : down).push(line);
    else if (!isData && now - old.told >= 6 * hour) { next[id].told = now; still.push(`${line}, уже ${duration(now - old.since)}`); }
  }
  const block = (title, lines) => lines.length ? [title + '\n' + lines.map(l => '• ' + l).join('\n')] : [];
  const parts = [...block('🔴 NetScope: збій', down), ...block('🔴 NetScope: збій триває', still), ...block('🟡 NetScope: проблема з даними', data), ...block('🟢 NetScope: відновлено', up)];
  return {next, changed: JSON.stringify(next) !== JSON.stringify(open), message: parts.length ? parts.join('\n\n') + '\n\n' + origin : ''};
}

async function send(env, text, fetcher) {
  let status = 'no connection';
  try {
    // The address holds the token: never log it or the error that quotes it.
    const r = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({chat_id: env.TELEGRAM_CHAT_ID, text, link_preview_options: {is_disabled: true}})
    });
    if (r.ok) return;
    status = r.status;
  } catch {}
  throw new Error('Telegram: ' + status);
}

export async function run(env, {weekly = false, now = Date.now(), fetcher = fetch, wait} = {}) {
  const open = await env.STATE.get('open', 'json') ?? {};
  if (weekly) {
    const names = checks.filter(c => open[c.id]).map(c => c.name);
    await send(env, 'ℹ️ Моніторинг NetScope працює. ' + (names.length ? 'Відкриті проблеми: ' + names.join(', ') + '.' : 'Відкритих проблем немає.'), fetcher);
    return;
  }
  const rows = await inspect(fetcher, wait);
  const {next, changed, message} = compare(open, rows, now);
  console.log(JSON.stringify({failed: rows.filter(r => r.reason).map(r => ({id: r.id, reason: r.reason})), sent: !!message}));
  // Remember only what was delivered: if Telegram fails, the next run sends it again.
  if (message) await send(env, message, fetcher);
  if (changed) await env.STATE.put('open', JSON.stringify(next));
}

export default {
  async scheduled(event, env) { await run(env, {weekly: event.cron.endsWith('MON')}); }
};
