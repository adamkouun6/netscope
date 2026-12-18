import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {blocklistPages, readManifest, renderBlocklists, resetManifestCache} from '../services/blocklists-page.mjs';

const manifest = {
  generatedAt: '2026-12-17T21:00:00.000Z', keyId: '821f1dd505be8665', publicKey: 'signing-key-821f1dd505be8665.pem',
  license: {file: 'LICENSE-GPL-3.0.txt'}, allowlist: {file: 'allowlist.txt'},
  categories: [
    {id: 'ads-multi', group: 'ads', default: true, name: {uk: 'Реклама <b>', en: 'Ads'}, count: 177677, file: 'ads-multi-9dbafc0f49e0.bin.gz', text: 'ads-multi-9dbafc0f49e0.txt.gz', source: {list: 'multi-onlydomains.txt', version: '2026.1217'}},
    {id: 'native-x', group: 'native', default: false, name: {uk: 'X', en: 'X'}, count: 5, file: '../../etc/passwd', text: 'javascript:alert(1)', source: {list: 'x'}},
  ],
};

function call(url: string) {
  const res: {status?: number, headers?: Record<string, string>, body?: string} = {};
  const handled = blocklistPages({url, method: 'GET'}, {writeHead(s: number, h: Record<string, string>) { res.status = s; res.headers = h; }, end(b?: string) { res.body = b; }});
  return {handled, ...res};
}

test('renders categories, licence, credit and escapes names; unsafe file names get no link', () => {
  const html = renderBlocklists(manifest, false);
  assert.ok(html.includes('Реклама &lt;b&gt;'));
  assert.ok(html.includes('177') && html.includes('увімкнено за замовчуванням'));
  assert.ok(html.includes('href="/blocklists/v1/ads-multi-9dbafc0f49e0.txt.gz"'));
  assert.ok(html.includes('href="/blocklists/v1/LICENSE-GPL-3.0.txt"'));
  assert.ok(html.includes('AdGuard') && html.includes('HaGeZi'));
  assert.ok(!html.includes('passwd') && !html.includes('javascript:'));
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('name="robots"'));
  assert.ok(renderBlocklists(manifest, true).includes('on by default'));
});

test('without a manifest the page says it is being prepared and is noindex', () => {
  const html = renderBlocklists(null, false);
  assert.ok(html.includes('Списки ще готуються'));
  assert.ok(html.includes('name="robots" content="noindex"'));
});

test('routes, trailing slash redirect and manifest file reading', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nsblp-'));
  try {
    process.env.BLOCKLIST_DIR = dir;
    resetManifestCache();
    assert.equal(readManifest(), null);
    await mkdir(join(dir, 'v1'));
    await writeFile(join(dir, 'v1', 'manifest.json'), JSON.stringify(manifest));
    resetManifestCache();
    assert.equal(readManifest()?.keyId, manifest.keyId);
    const page = call('/en/blocklists');
    assert.equal(page.handled, true);
    assert.equal(page.status, 200);
    assert.ok(page.body?.includes('NetScope blocklists'));
    const slash = call('/blocklists/');
    assert.equal(slash.status, 308);
    assert.equal(slash.headers?.Location, '/blocklists');
    for (const url of ['/blocklists/v1/manifest.json', '/blocklistsx', '/en/blocklists/x']) assert.equal(call(url).handled, false, url);
  } finally { delete process.env.BLOCKLIST_DIR; resetManifestCache(); await rm(dir, {recursive: true, force: true}); }
});
