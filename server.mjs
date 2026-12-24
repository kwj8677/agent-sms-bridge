#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config } from './config.mjs';
import { store, check } from './store.mjs';
import { page, smsUrl } from './page.mjs';

const prefix = '/sms-bridge/';
const signature = (token, id) => createHmac('sha256', token).update('send:' + id).digest('base64url');

function matches(value, expected) {
  const bytes = Buffer.from(value ?? '');
  const secret = Buffer.from(expected);
  return bytes.length === secret.length && timingSafeEqual(bytes, secret);
}

function valid(value, max) {
  return typeof value === 'string' && value.isWellFormed() && value.trim() && value.length <= max;
}

function limit(params, fallback, max) {
  const raw = params.get('limit');
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n)) return fallback;
  return Math.min(max, Math.max(1, n));
}

async function body(req) {
  check(/^application\/json(?:;|$)/i.test(req.headers['content-type']), 415, 'expected_json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 16384, 413, 'too_large');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Keep request content out of errors.
  }
  check(false);
}

function validDate(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false;
  const date = value.slice(0, 10);
  return /^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d))?$/.test(value) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

function list(items) {
  return { count: items.length, items };
}

export function bridge(settings) {
  const { token, dir } = settings;
  const db = store(dir);
  async function route(req, res) {
    const { pathname, searchParams: params } = new URL(req.url, 'http://localhost');
    const route = req.method + ' ' + pathname;
    const id = params.get('id');
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization)?.[1];
    const signed = route === 'GET /sms-bridge/send' && params.getAll('id').length === 1 &&
      params.getAll('k').length === 1 && matches(params.get('k'), signature(token, id));
    check(matches(bearer, token) || signed, 401, 'unauthorized');

    switch (route) {
      case 'POST /sms-bridge/outbox': {
        const { to, text, note } = await body(req);
        check(valid(to, 64) && !/[^+0-9 -]/.test(to));
        const number = to.replace(/[ -]/g, '');
        check(/^\+?\d{8,20}$/.test(number));
        check(valid(text, 2000) && (note === undefined || note === '' || valid(note, 200)));
        return { id: await db.queue({ to: number, text, note: note ?? null }) };
      }
      case 'GET /sms-bridge/outbox': {
        const pending = await db.pending(limit(params, 10, 100));
        return list(pending.map(item => {
          const { id, to, text, createdAt } = item;
          const query = new URLSearchParams({ id, k: signature(token, id) });
          return { id, to, text, createdAt, smsUrl: smsUrl(item), sendUrl: settings.origin + prefix + 'send?' + query };
        }));
      }
      case 'POST /sms-bridge/inbox': {
        const { sender, text, source = 'device', receivedAt } = await body(req);
        check(valid(sender, 64) && valid(text, 2000) && valid(source, 32));
        check(receivedAt === undefined || validDate(receivedAt), 400, 'invalid_received_at');
        return { id: await db.receive({ sender, text, source, receivedAt }) };
      }
      case 'GET /sms-bridge/inbox':
        return list(await db.inbox(limit(params, 20, 200)));
      case 'POST /sms-bridge/ack': {
        const { id, status } = await body(req);
        check(valid(id, 64) && ['sent', 'failed'].includes(status));
        await db.ack(id, status);
        return { id, status };
      }
      case 'GET /sms-bridge/send': {
        const item = await db.preview(id);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(page(item, req.headers['user-agent']));
        return;
      }
      default:
        check(false, 404, 'not_found');
    }
  }

  return createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    try {
      const result = await route(req, res);
      if (result) res.end(JSON.stringify({ ok: true, ...result }));
    } catch (error) {
      res.statusCode = error.status ?? 500;
      res.end(JSON.stringify({ ok: false, error: error.status ? error.message : 'internal_error' }));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const settings = config();
    const server = bridge(settings);
    server.on('error', () => {
      console.error('Cannot listen. Check SMS_HOST and SMS_PORT.');
      process.exitCode = 1;
    });
    server.listen(settings.port, settings.host, () => console.log('SMS bridge ready'));
  } catch {
    console.error('Check SMS_TOKEN (32–256 URL-safe characters), SMS_PORT and SMS_URL.');
    process.exitCode = 1;
  }
}
