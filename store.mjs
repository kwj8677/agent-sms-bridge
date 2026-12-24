import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function check(condition, status = 400, code = 'invalid_body') {
  if (!condition) throw Object.assign(new Error(code), { status });
}

async function read(file, fallback) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function replace(file, contents) {
  const temp = file + '.' + randomUUID();
  try {
    await writeFile(temp, contents, { mode: 0o600, flag: 'wx', flush: true });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

const line = item => JSON.stringify(item) + '\n';
const now = () => new Date().toISOString();

export function store(dir) {
  const inbox = join(dir, 'inbox.jsonl');
  const outbox = join(dir, 'outbox.json');
  let tail = Promise.resolve();

  function serial(operation) {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  }

  async function messages() {
    const data = await read(inbox, '');
    return data.trimEnd().split('\n').filter(Boolean).map(row => JSON.parse(row));
  }

  async function drafts() {
    return JSON.parse(await read(outbox, '{"items":[]}')).items;
  }

  async function save(items) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await replace(outbox, JSON.stringify({ items }));
  }

  return {
    receive(fields) {
      return serial(async () => {
        const items = await messages();
        const id = 'in_' + randomUUID();
        items.push({ id, ...fields, receivedAt: fields.receivedAt ?? now() });
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await replace(inbox, items.slice(-500).map(line).join(''));
        return id;
      });
    },
    inbox(limit) {
      return serial(async () => (await messages()).slice(-limit).reverse());
    },
    queue(fields) {
      return serial(async () => {
        const items = await drafts();
        check(items.filter(item => item.status === 'pending').length < 500, 409, 'queue_full');
        const id = 'out_' + randomUUID();
        items.push({ id, ...fields, createdAt: now(), status: 'pending', ackedAt: null });
        await save(items);
        return id;
      });
    },
    pending(limit) {
      return serial(async () => (await drafts()).filter(item => item.status === 'pending').slice(0, limit));
    },
    preview(id) {
      return serial(async () => {
        const item = (await drafts()).find(entry => entry.id === id);
        check(item?.status === 'pending', 404, 'not_found');
        return item;
      });
    },
    ack(id, status) {
      return serial(async () => {
        const items = await drafts();
        const item = items.find(entry => entry.id === id);
        check(item, 404, 'not_found');
        if (item.status === status) return;
        check(item.status === 'pending', 409, 'already_acknowledged');
        const pending = items.filter(entry => entry.status === 'pending' && entry !== item);
        const history = items.filter(entry => entry.status !== 'pending').slice(-99);
        await save([...pending, ...history, { ...item, status, ackedAt: now() }]);
      });
    },
  };
}
