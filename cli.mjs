#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { config } from './config.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const usage = `sms-bridge-cli
  queue --to NUMBER --text TEXT [--note NOTE]
  list [--limit N]
  inbox [--limit N]
  receive --sender NAME --text TEXT [--source SOURCE] [--receivedAt DATE]
  ack ID --status sent|failed`;

const string = { type: 'string' };
const commands = {
  queue: { to: string, text: string, note: string },
  list: { limit: string },
  inbox: { limit: string },
  receive: { sender: string, text: string, source: string, receivedAt: string },
  ack: { status: string },
};

export async function run([command, ...args], env = process.env, transport = fetch) {
  if (command === '--help' || command === '-h') return usage;
  if (!Object.hasOwn(commands, command)) throw new Error(usage);
  const { values, positionals } = parseArgs({
    args, options: commands[command], allowPositionals: command === 'ack',
  });
  if (command === 'ack') {
    if (positionals.length !== 1 || !['sent', 'failed'].includes(values.status)) throw new Error(usage);
    values.id = positionals[0];
  }
  if (command === 'queue' && (!values.to || !values.text)) throw new Error(usage);
  if (command === 'receive' && (!values.sender || !values.text)) throw new Error(usage);

  const { origin, token } = config(env);
  const endpoint = { queue: 'outbox', list: 'outbox', receive: 'inbox', inbox: 'inbox', ack: 'ack' }[command];
  const url = new URL('/sms-bridge/' + endpoint, origin);
  const request = {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  };
  if (command === 'list' || command === 'inbox') {
    if (values.limit !== undefined) url.searchParams.set('limit', values.limit);
  } else {
    request.method = 'POST';
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(values);
  }

  const response = await transport(url, request);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const result = await run(process.argv.slice(2));
    console.log(typeof result === 'string' ? result : JSON.stringify(result));
  } catch (error) {
    const safe = error.message === usage || /^(HTTP \d{3}$|Set SMS_TOKEN |Invalid SMS_PORT|SMS_URL must)/.test(error.message);
    console.error(safe ? error.message : 'Request failed. Check arguments, SMS_URL and server availability.');
    process.exitCode = 1;
  }
}
