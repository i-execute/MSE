# MSE Tunnel

The **MSE Tunnel** subsystem exposes the local MSE Gateway or Router to the outside world via Tailscale Funnel (primary) or Cloudflare Quick Tunnels (fallback), providing a stable HTTPS endpoint for browser extensions without opening firewall ports or acquiring public IPv4 addresses.

---

## Capabilities

- **Tailscale Funnel**: Zero-configuration, permanent HTTPS address (`https://<node>.<tailnet>.ts.net`) using Tailscale certificates.
- **Tailscale Serve**: Private access restricted to devices enrolled in the owner's tailnet.
- **Automated Health Watchdog**: Monitors edge connectivity and restarts services or clears stale bindings upon detecting upstream failures.
- **Tunnel Doctor**: Diagnoses DNS resolution, IPv4/IPv6 reachability, edge TLS handshakes, and port bindings.
- **Cloudflare Quick Tunnel**: Temporary ephemeral tunnel fallback (`*.trycloudflare.com`) if Tailscale is unavailable.

---

## Command Reference (`mse-tunnel.sh`)

| Command | Arguments | Description |
|---|---|---|
| `install` | | Install Tailscale if not present on the host |
| `up` | `[--exit-node]` | Bring Tailscale up using auth key from environment |
| `funnel` | `<port>` | Expose local port via public Tailscale Funnel HTTPS |
| `serve` | `<port>` | Expose local port to Tailscale tailnet only |
| `funnel-reset` | `[port]` | Reset serve/funnel mappings and restart `tailscaled` |
| `doctor` | `[--json]` | Run deep network and edge diagnostic tests |
| `watchdog` | `[--once]` | Health monitor that triggers automatic recovery if `/health` fails |
| `cloudflared` | `[port]` | Spawn a temporary Cloudflare tunnel fallback |
| `off` | | Stop funnel and serve mappings |
| `status` | `[--json]` | Inspect active backend, status, and external URL |
| `url` | | Print active public tunnel URL (clean string) |
| `wait` | `[--timeout N]` | Wait until the external URL answers `200 OK` on `/health` |

---

## Python CLI Usage

```bash
# Check tunnel status
python3 -m Tunnel.tunnel status

# Get public URL
python3 -m Tunnel.tunnel url

# Run diagnostic doctor
python3 -m Tunnel.tunnel doctor --json
```

---

## Configuration (`/etc/mse/mse.env`)

```ini
MSE_PORT=34851
MSE_TAILSCALE_KEY=tskey-auth-...
MSE_STATE_DIR=/var/lib/mse
MSE_ENV_FILE=/etc/mse/mse.env
```
