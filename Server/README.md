# MSE router

The OpenAI-compatible gateway behind the MSE extension: a device key on the client, an allow list by Moodle id,
quotas, streaming, a log. The outside world reaches it only through tailscale.

```bash
# Load the installer's settings before starting the router by hand.
set -a; . /etc/mse/mse.env; set +a
node mse-router.js
```

Health check: `curl -s http://127.0.0.1:$MSE_PORT/health` → `"role":"router"`.

Allow a person by id:

```bash
curl -X POST http://127.0.0.1:$MSE_PORT/admin/allow \
  -H "x-admin-token: $MSE_ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"moodleId":"12345"}'
```

A fresh install selects distinct available loopback ports and saves them in `mse.env`; updates retain them.
The OpenAI-compatible backend is separate from this repository and must itself listen on `MSE_UPSTREAM_PORT`.
The bind probe cannot reserve a port until services start, so another process could claim it in between.

A new application is queued (`/admin/applications`), and the bot drains that queue to ping the owner in Telegram.

Flags: none of this is meant to be typed by hand on a fresh machine — `Storage/get.sh` installs everything and
`sudo mse` is the panel. The full brief for an agent that brings it up is in `AGENT-TASK.md`.

`mse-server.js` is the older 1.0 gateway (no proxying); the tests keep it working as a reference.


## Diagnostics 2.6

POST `/mse/v1/dump` requires an active device key. Quota is configurable (default unlimited or 50 dumps/day per device); payloads are up to 256 KiB, larger snapshots are marked `truncated`. Data is stored in `$MSE_DATA_DIR/dumps` (`/var/lib/mse/dumps` on installed servers, `~/.local/share/mse/dumps` on manual runs; directory 0700, files 0600), preserving up to 100 dumps. Listing and reading are restricted to admin API; bot notifies the owner and delivers files. Never commit dumps to git.

New key registration always awaits explicit owner approval; existing key-to-ID binding is immutable. Initial application contains the Moodle ID claimed by the client: this is not a cryptographic assertion from Moodle server, so the owner must verify the application before approving.

Known sensitive fields, visible cookies, and hidden/password field values are sanitized; arbitrary secrets inside question texts or HTML cannot be reliably identified automatically. Dumps may contain personal user data.

## AI backend (AI_PROXY, SOCKS5 & Geo-block)

Connecting to AI backends (OpenAI, Claude, etc.):
* `AI_PROXY` — SOCKS5 proxy setting for AI backend (format: `socks5://<host>:<port>`, e.g. `socks5://127.0.0.1:1080`).
* Default: empty (direct connection).
* Datacenter IPs of upstream providers may be blocked with `User location is not supported` error — in such cases configure `AI_PROXY`.
* Geo-block check: verify model response directly vs through SOCKS5 (`curl --socks5-hostname <host>:<port> ...`).
* Upstream python runner uses PySocks (`pysocks` package in venv) and requires IPv4-only getaddrinfo (PySocks does not support IPv6).
