# Agent SMS Bridge

[한국어](README.ko.md) · [Quick start](#quick-start) · [HTTP API](#http-api) · [Deployment](#deployment)

Queue a draft from an agent. Review it on a phone. Tap once to open the SMS composer, then press **Send** yourself.

A small, single-user HTTP service and CLI built entirely on Node.js. No WDA, silent sending, carrier gateway or automatic access to a phone’s inbox. A device integration must forward incoming messages explicitly.

```mermaid
flowchart LR
  A[Agent / CLI] -->|Bearer · queue, list, ack| B[Node HTTP]
  D[Device automation] -->|Bearer · POST inbox| B
  B -->|Read / write| F[(JSON + JSONL)]
  A -->|Private signed URL| P[Phone browser]
  P -->|GET preview| B
  P -->|Tap sms:| M[Messages]
  M -->|User presses Send| S[Carrier]
```

## Quick start

Use Node.js 22+ and npm from the extracted package or checkout. No dependency installation needed. Run in a fresh directory with no existing `.env`. The command creates a private random token. Keep this terminal running.

```sh
node -v
npm test
umask 077
node -e "console.log('SMS_TOKEN=' + require('node:crypto').randomBytes(32).toString('hex'))" > .env
node --env-file=.env server.mjs
```

In another POSIX shell in the same directory, try a local round trip with dummy data.

```sh
sms() { node --env-file=.env cli.mjs "$@"; }
sms queue --to 010-0000-0000 --text 'Hello from Example Shop' --note demo
sms list --limit 1
sms receive --sender 'Example Shop' --text 'Received'
sms inbox --limit 5
```

`queue` returns `{ok,id}`. Copy the actual ID into the shell variable `ID`. The first pending item in `list` contains a private `sendUrl`. Open it locally to inspect the draft. For this dry run, mark it failed without sending. The final list should have `count: 0` on a fresh store.

```sh
sms ack "$ID" --status failed
sms list
```

For installed commands, run `npm install --global .` from the checkout and export `SMS_TOKEN` in both shells. Use `sms-bridge` for the server and `sms-bridge-cli --help` for syntax. CLI success prints one JSON line, failures write to stderr and exit 1. `list` reads pending drafts, `receive` simulates an inbound integration, and `ack ID --status sent|failed` records your report. After a timeout, check the queue before retrying a write.

## From a phone

Loopback points to the device opening the link. Put a trusted HTTPS reverse proxy on the server, forward `/sms-bridge/` unchanged to the loopback listener, and set `SMS_URL=https://sms.example.invalid` using your reachable origin. Restart with that setting and run `list` again. Share just the individual `sendUrl` privately. A tap on **Open Messages** opens the composer. Check both fields, send manually, then report `sent` or `failed` through the CLI.

The page selects `sms:number&body=…` for Apple-style user agents and `sms:number?body=…` otherwise. Browser and OS support varies. If the body is missing, copy it from the preview. A desktop or embedded browser may have no SMS handler. Opening a page never acknowledges a draft. The bridge cannot verify delivery, detect cancellations or prevent two people using the same open draft. Carrier charges may apply.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `SMS_TOKEN` | required | 32–256 characters from letters, digits, `_` and `-`. Generate 32 random bytes as above. |
| `SMS_HOST` | `127.0.0.1` | Server bind address |
| `SMS_PORT` | `8080` | Listener port |
| `SMS_URL` | `http://127.0.0.1:8080` | CLI target and server preview origin. Default port follows `SMS_PORT`. No path, credentials, query or fragment. |
| `SMS_STATE_DIR` | `~/.local/state/agent-sms-bridge` | Uses `$XDG_STATE_HOME/agent-sms-bridge` when set. Use a dedicated private directory. |

Copy optional settings from [.env.example](.env.example). Node reads the file with `--env-file=.env`. Exported environment values take precedence.

## HTTP API

All paths below start with `/sms-bridge/`. Send `Authorization: Bearer $SMS_TOKEN` on every API request. The signed preview also accepts its own key. POST JSON objects with `Content-Type: application/json`, up to 16 KiB per request. Example with the token exported in the shell:

```sh
curl -sS -H "Authorization: Bearer $SMS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"to":"010-0000-0000","text":"Hello"}' \
  http://127.0.0.1:8080/sms-bridge/outbox
```

| Method and path | CLI | Input → result |
| --- | --- | --- |
| `POST outbox` | `queue --to NUMBER --text TEXT [--note NOTE]` | `{to,text,note?}` → `{ok,id}` |
| `GET outbox?limit=N` | `list [--limit N]` | Oldest pending first, default 10, max 100. Each item has `id,to,text,createdAt,smsUrl,sendUrl`. |
| `GET send?id=…&k=…` | Open `sendUrl` | Read-only HTML for one pending draft |
| `POST ack` | `ack ID --status sent` | `{id,status}` → `{ok,id,status}`. `sent` or `failed` is final. Repeating the same result succeeds while retained. |
| `POST inbox` | `receive --sender NAME --text TEXT [--source SOURCE] [--receivedAt DATE]` | `{sender,text,source?,receivedAt?}` → `{ok,id}` |
| `GET inbox?limit=N` | `inbox [--limit N]` | Newest insertion first, default 20, max 200. Each item has `id,sender,text,source,receivedAt`. |

Lists return `{ok:true,count,items}`. Limits clamp to 1 through the maximum. Invalid or unsafe integers use the default. Use one optional leading `+` and 8–20 digits for `to` (64 input characters max, spaces and hyphens removed). Text must be nonblank, up to 2,000 UTF-16 units. Note is stored privately, up to 200. Sender and source allow 64 and 32 respectively. Source defaults to `device`. Use a calendar date or ISO timestamp with timezone, e.g. `2026-01-01T12:00:00Z`. The server supplies UTC time when omitted.

Errors return `{ok:false,error}`. **400** invalid input, **401** invalid credential, **404** missing or closed item or unknown route, **409** full queue or conflicting acknowledgment, **413** oversized body, **415** wrong media type, **500** internal error. The CLI prints the HTTP status on rejection.

## Security and storage

- The server requires a secret at startup. Bearer comparison uses `timingSafeEqual` for equal-length bytes. A token grants full read/write access. Keep it out of URLs, chats, shell history and logs. Use a trusted client for agents. CLI arguments, JSON output and process environments may expose sensitive data.
- `k` is a base64url HMAC-SHA256 over `send:` plus the ID, keyed by the token. Anyone with the URL can read that recipient and body repeatedly until acknowledgment or token rotation. No timed expiry or login. Acknowledgment blocks future preview loads. Already copied text, open pages and `smsUrl` survive. Rotate by replacing the secret on all clients and restarting the server.
- Use TLS outside loopback. Restrict access and rate-limit at the proxy. Suppress query strings, authorization headers and bodies in logs. Browser history, link previews and screenshots can leak drafts despite no-store and no-referrer headers.
- Run one process per directory on local disk. Files are plaintext, created with mode 0600 in a 0700 directory. Writes are serialized and replaced by same-directory rename. `inbox.jsonl` keeps 500 recent messages. `outbox.json` keeps 500 pending plus 100 recent outcomes. Full queues reject new drafts. Plan deletion and backups accordingly. No automatic retries, deduplication, user isolation or distributed locking.

## Deployment

Stop the quick-start process before reusing its port. Choose one deployment.

### Docker Compose

Use the generated `.env`. Compose publishes only on loopback and keeps the named volume across `down`. The image runs as a non-root user. Set `SMS_URL` in `.env` for remote previews.

```sh
docker compose up --build -d
docker compose exec -T bridge node cli.mjs list
docker compose down
```

### Docker

Build with `docker build -t agent-sms-bridge .`. Use a token-only `.env` for this command so the image can bind inside the container.

```sh
docker run --rm --env-file .env -p 127.0.0.1:8080:8080 \
  -v messages:/data agent-sms-bridge
```

### systemd user service

Place the checkout at `~/agent-sms-bridge` with a private `.env`. Adjust the Node executable in [the unit](deploy/sms-bridge.service) to match `command -v node`.

```sh
mkdir -p ~/.config/systemd/user
cp deploy/sms-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now sms-bridge
systemctl --user status sms-bridge
```

## Verification

`npm test` uses a temporary store and loopback HTTP. If binding is forbidden with EPERM, it reports the fallback and exercises Node HTTP over paired memory streams with the same CLI command handler. No SMS is sent. For a device check, open a dummy preview on each phone, inspect the composer, cancel, acknowledge as failed and reload the link to confirm a 404.

[MIT](LICENSE)
