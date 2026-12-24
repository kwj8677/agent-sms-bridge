import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bridge } from '../server.mjs';
import { config } from '../config.mjs';

import { run } from '../cli.mjs';
import { memoryFetch } from './transport.mjs';
import { once } from 'node:events';

const token = randomBytes(32).toString('hex');
const draft = { to: '010-0000-0000', text: 'Hi & <script>\n안녕 🌿', note: 'private' };
const message = { sender: 'Example Shop', text: 'Hello' };
let dir, server, origin;
let fetch = globalThis.fetch;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sms-'));
  const settings = { token, dir };
  server = bridge(settings);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    console.log('Local bind restricted. Using in-memory HTTP.');
    origin = 'http://localhost';
    fetch = memoryFetch(server);
  }
  settings.origin = origin;
});

beforeEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

after(async () => {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

function request(path, data, status = 200) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  return fetch(origin + '/sms-bridge/' + path, {
    method: data ? 'POST' : 'GET', headers, body: data && JSON.stringify(data),
  }).then(async response => {
    assert.equal(response.status, status);
    return response.json();
  });
}

async function queued() {
  await request('outbox', draft);
  return (await request('outbox')).items[0];
}

test('requires a secret and rejects ambiguous origins', () => {
  assert.throws(() => config({}));
  assert.throws(() => config({ SMS_TOKEN: token, SMS_URL: 'https://example.invalid/path' }));
  assert.equal(config({ SMS_TOKEN: token }).host, '127.0.0.1');
});

test('rejects missing, query and incorrect credentials', async () => {
  for (const headers of [{}, { Authorization: 'Bearer ' + randomBytes(32).toString('hex') }]) {
    const response = await fetch(origin + '/sms-bridge/outbox?t=' + token, { headers });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, 'unauthorized');
  }
});

test('validates recipient, message and note', async () => {
  for (const to of ['+000+00000', '123', '00000000?body=x', '00000000\n', null]) {
    await request('outbox', { ...draft, to }, 400);
  }
  for (const text of [' ', 'x'.repeat(2001), '\ud800', false]) {
    await request('outbox', { ...draft, text }, 400);
  }
  await request('outbox', { ...draft, note: 'x'.repeat(201) }, 400);
});

test('rejects malformed, oversized and non-JSON requests', async () => {
  await request('inbox', { ...message, text: 'x'.repeat(17000) }, 413);
  const headers = { Authorization: 'Bearer ' + token };
  for (const status of [415, 400]) {
    const response = await fetch(origin + '/sms-bridge/inbox', { method: 'POST', headers, body: '{' });
    assert.equal(response.status, status);
    headers['Content-Type'] = 'application/json';
  }
});

test('escapes preview, hides note and encodes both URI variants', async () => {
  const item = await queued();
  assert.equal(item.to, draft.to.replaceAll('-', ''));
  assert.equal(item.smsUrl, 'sms:' + item.to + '?body=' + encodeURIComponent(draft.text));
  assert.ok(!item.sendUrl.includes(token));
  for (const agent of ['Android', 'iPhone']) {
    const res = await fetch(item.sendUrl, { headers: { 'User-Agent': agent } });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    const html = await res.text();
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>|private/);
    assert.ok(html.includes(agent === 'Android' ? item.smsUrl : item.smsUrl.replace('?', '&amp;')));
  }
});

test('binds the signature to one draft and route', async () => {
  const first = await queued();
  const second = await request('outbox', draft);
  const url = new URL(first.sendUrl);
  url.searchParams.set('id', second.id);
  assert.equal((await fetch(url)).status, 401);
  url.pathname = '/sms-bridge/inbox';
  assert.equal((await fetch(url)).status, 401);
});

test('a fresh server reads persisted drafts and invalidates links on rotation', async () => {
  const item = await queued();
  const reopened = memoryFetch(bridge({ dir, origin, token }));
  assert.equal((await reopened(item.sendUrl)).status, 200);
  const rotated = memoryFetch(bridge({ dir, origin, token: randomBytes(32).toString('hex') }));
  assert.equal((await rotated(item.sendUrl)).status, 401);
});

test('CLI help works without credentials', async () => {
  assert.match(await run(['--help'], {}), /queue --to NUMBER/);
  await assert.rejects(run(['list'], {}), /SMS_TOKEN/);
});

test('ack is idempotent, final and closes the preview', async () => {
  const { id, sendUrl } = await queued();
  await request('ack', { id, status: 'unknown' }, 400);
  await request('ack', { id, status: 'sent' });
  await request('ack', { id, status: 'sent' });
  await request('ack', { id, status: 'failed' }, 409);
  await request('ack', { id: 'missing', status: 'sent' }, 404);
  assert.equal((await fetch(sendUrl)).status, 404);
  assert.deepEqual((await request('outbox')).items, []);
});

test('serializes concurrent writes and clamps limits in FIFO order', async () => {
  await Promise.all(Array.from({ length: 15 }, () => request('outbox', draft)));
  const { items } = await request('outbox?limit=999');
  assert.equal(new Set(items.map(item => item.id)).size, 15);
  assert.equal((await request('outbox?limit=3')).count, 3);
  assert.equal((await request('outbox?limit=0')).items[0].id, items[0].id);
  assert.equal((await request('outbox?limit=-1')).items.length, 10);
});

test('validates calendar dates and persists newest messages first on read', async () => {
  await request('inbox', { ...message, receivedAt: '2026-02-30' }, 400);
  await request('inbox', { ...message, receivedAt: '2026-02-28T23:00:00Z' });
  const { id } = await request('inbox', message);
  assert.equal((await request('inbox?limit=1')).items[0].id, id);
  const rows = (await readFile(join(dir, 'inbox.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(JSON.parse(rows[1]).id, id);
});

test('preserves pending records at capacity and rotates inbox and history', async () => {
  await request('inbox', message);
  await writeFile(join(dir, 'inbox.jsonl'), '{"id":"old"}\n'.repeat(500));
  await request('inbox', message);
  assert.equal((await readFile(join(dir, 'inbox.jsonl'), 'utf8')).trim().split('\n').length, 500);
  const items = Array.from({ length: 600 }, (_, i) => ({ id: String(i), status: i < 500 ? 'pending' : 'sent' }));
  const file = join(dir, 'outbox.json');
  await writeFile(file, JSON.stringify({ items }));
  await request('outbox', draft, 409);
  await request('ack', { id: '0', status: 'failed' });
  await request('outbox', draft);
  const result = JSON.parse(await readFile(file, 'utf8')).items;
  assert.equal(result.length, 600);
  assert.equal(result[0].id, '1');
  assert.ok(!result.some(item => item.id === '500'));
});

test('storage failure preserves corrupt data and allows recovery', async () => {
  await queued();
  const file = join(dir, 'outbox.json');
  await writeFile(file, '{');
  await request('outbox', draft, 500);
  assert.equal(await readFile(file, 'utf8'), '{');
  await rm(file);
  await request('outbox', draft);
});

test('CLI round trip and status conflict', async () => {
  const cli = async (...args) => {
    if (!server.listening) return run(args, { SMS_URL: origin, SMS_TOKEN: token }, fetch);
    const { stdout } = await promisify(execFile)(process.execPath, ['cli.mjs', ...args], {
      env: { SMS_URL: origin, SMS_TOKEN: token },
    });
    return JSON.parse(stdout);
  };
  const { id } = await cli('queue', '--to', draft.to, '--text', draft.text);
  assert.equal((await cli('list')).items[0].id, id);
  await cli('ack', id, '--status', 'failed');
  await cli('receive', '--sender', message.sender, '--text', message.text);
  assert.equal((await cli('inbox')).items[0].text, message.text);
  await assert.rejects(cli('ack', id, '--status', 'sent'), error => (error.stderr ?? error.message).includes('409'));
});
