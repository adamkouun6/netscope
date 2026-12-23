// One-time setup: node infra/uptime/setup.mjs
// Asks for the bot token, finds the chat, sends a test message, stores both as Worker secrets and deploys.
// The token goes only to Telegram and to Cloudflare; it is not written to disk or shown.
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {Writable} from 'node:stream';

const cwd = import.meta.dirname;
const wrangler = (args, input) => {
  const r = spawnSync('npx --yes wrangler@4 ' + args, {cwd, shell: true, input, stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit']});
  if (r.status) { console.error('Помилка команди: wrangler ' + args); process.exit(1); }
};
const ask = (text, hidden) => new Promise(done => {
  process.stdout.write(text);
  const output = hidden ? new Writable({write: (_c, _e, next) => next()}) : process.stdout;
  const rl = createInterface({input: process.stdin, output, terminal: true});
  rl.question('', answer => { rl.close(); if (hidden) process.stdout.write('\n'); done(answer.trim()); });
});

const token = await ask('Токен бота від @BotFather (не показується): ', true);
if (!/^\d+:[\w-]{30,}$/.test(token)) { console.error('Це не схоже на токен бота.'); process.exit(1); }
const api = async (method, body) => {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(15000)});
    const data = await r.json();
    if (data.ok) return data.result;
    console.error('Telegram: ' + data.description);
  } catch { console.error('Telegram не відповідає.'); }
  process.exit(1);
};
const bot = await api('getMe');
let chat;
while (!chat) {
  await ask(`Відкрийте https://t.me/${bot.username}, натисніть Start і поверніться сюди. Потім Enter: `);
  chat = (await api('getUpdates')).map(u => u.message?.chat).filter(c => c?.type === 'private').at(-1);
  if (!chat) console.log('Повідомлення ще не видно.');
}
const code = String(Math.floor(1000 + Math.random() * 9000));
await api('sendMessage', {chat_id: chat.id, text: 'Код для налаштування моніторингу NetScope: ' + code});
if (await ask('Введіть код, який надіслав бот: ') !== code) { console.error('Код не збігається: можливо, боту написав хтось інший. Запустіть ще раз.'); process.exit(1); }

wrangler('login');
wrangler('secret put TELEGRAM_BOT_TOKEN', token);
wrangler('secret put TELEGRAM_CHAT_ID', String(chat.id));
wrangler('deploy');
console.log('Готово. Перша перевірка почнеться протягом кількох хвилин.');
