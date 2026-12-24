import { homedir } from 'node:os';
import { join } from 'node:path';

export function config(env = process.env) {
  const token = env.SMS_TOKEN;
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token ?? '')) {
    throw new Error('Set SMS_TOKEN to a random secret (32–256 URL-safe characters)');
  }
  const port = Number(env.SMS_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMS_PORT');
  const url = new URL(env.SMS_URL || 'http://127.0.0.1:' + port);
  if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/') {
    throw new Error('SMS_URL must be an HTTP(S) origin');
  }
  const root = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  const dir = env.SMS_STATE_DIR || join(root, 'agent-sms-bridge');
  return { token, port, host: env.SMS_HOST || '127.0.0.1', origin: url.origin,
    dir: dir.replace(/^~(?=\/|$)/, () => homedir()) };
}
