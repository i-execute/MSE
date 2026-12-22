#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${MSE_ENV_FILE:-/etc/mse/mse.env}"
STATE_DIR="${MSE_STATE_DIR:-/var/lib/mse}"
GATEWAY_PORT="${MSE_GATEWAY_PORT:-${MSE_PORT:-}}"
TUNNEL_BACKEND_FILE="$STATE_DIR/tunnel.json"
TS_BIN="${MSE_TAILSCALE_BIN:-tailscale}"
TS_SOCK="${MSE_TAILSCALE_SOCKET:-}"
LOG_TAG="mse-tunnel"
TMP_REASON="$(mktemp 2>/dev/null || echo /tmp/mse-tunnel-reason.$$)"
trap 'rm -f "$TMP_REASON"' EXIT

say() { printf '%s\n' "$*"; }
note() { printf '%s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

env_get() {
  local key="$1" fallback="${2:-}"
  local value=""
  if [ -f "$ENV_FILE" ]; then
    value="$(grep -E "^${key}=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
    value="${value%\"}"; value="${value#\"}"; value="${value%\'}"; value="${value#\'}"
  fi
  if [ -z "$value" ]; then value="${!key:-$fallback}"; fi
  printf '%s' "$value"
}

GATEWAY_PORT="${GATEWAY_PORT:-$(env_get MSE_PORT)}"

ts() {
  if [ -n "$TS_SOCK" ]; then "$TS_BIN" --socket="$TS_SOCK" "$@"; else "$TS_BIN" "$@"; fi
}

cmd_notify_bot() {
  (umask 077; printf '%s\n' "$1" > "$STATE_DIR/tunnel-notice")
}

cmd_install() {
  if have "$TS_BIN"; then say "tailscale: already installed ($(ts version 2>/dev/null | head -1))"; return 0; fi
  say "tailscale: installing…"
  if have curl; then
    curl -4 -fsSL https://tailscale.com/install.sh | sh
  else
    die "no curl: install tailscale by hand (https://tailscale.com/download)"
  fi
  have "$TS_BIN" || die "the install produced no tailscale binary"
  say "tailscale: installed"
}

cmd_up() {
  local exit_node=0
  for a in "$@"; do [ "$a" = "--exit-node" ] && exit_node=1; done
  have "$TS_BIN" || die "tailscale is not installed: mse-tunnel.sh install"
  local key tags hostname args
  key="$(env_get MSE_TAILSCALE_KEY)"
  tags="$(env_get MSE_TAILSCALE_TAGS)"
  hostname="$(env_get MSE_TAILSCALE_HOSTNAME "mse-gateway")"
  if ts status >/dev/null 2>&1 && ts status --json 2>/dev/null | grep -Eq '"BackendState":[[:space:]]*"Running"'; then
    say "tailscale: already up"; return 0
  fi
  args=(up --hostname="$hostname")
  [ -n "$key" ] && args+=("--auth-key=$key") || note "no MSE_TAILSCALE_KEY: a browser login link is printed instead"
  [ -n "$tags" ] && args+=("--advertise-tags=$tags")
  [ "$exit_node" = "1" ] && args+=("--advertise-exit-node")
  args+=(--accept-dns=false)
  ts "${args[@]}"
  say "tailscale: $(ts status 2>/dev/null | head -1)"
}

dns_name() {
  ts status --json 2>/dev/null | python3 -c '
import json,sys
try:
    d=json.load(sys.stdin)
except Exception:
    sys.exit(0)
self_=d.get("Self") or {}
name=str(self_.get("DNSName") or "").strip().rstrip(".")
if not name:
    name=str(d.get("MagicDNSSuffix") or "").strip().rstrip(".")
    host=str(self_.get("HostName") or "").strip()
    if name and host: name=host+"."+name
print(name)
' 2>/dev/null || true
}

write_state() {
  local mode="$1" port="$2" url="$3"
  mkdir -p "$STATE_DIR" 2>/dev/null || true
  python3 - "$TUNNEL_BACKEND_FILE" "$mode" "$port" "$url" <<'PY' 2>/dev/null || true
import json,sys,datetime
path,mode,port,url=sys.argv[1:5]
rec={"backend":"tailscale","mode":mode,"port":int(port or 0),"url":url,
     "at":datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z")}
try:
    old=json.load(open(path))
    if isinstance(old,dict): rec={**old,**rec}
except Exception:
    pass
json.dump(rec,open(path,"w"),indent=1)
PY
  if [ -f "$ENV_FILE" ] && [ -n "$url" ]; then
    python3 - "$ENV_FILE" "MSE_PUBLIC_URL" "$url" <<'PY' 2>/dev/null || true
import sys,re
path,key,value=sys.argv[1:4]
try:
    lines=open(path).read().splitlines()
except Exception:
    lines=[]
out=[l for l in lines if not l.startswith(key+"=")]
out.append(f'{key}={value}')
open(path,"w").write("\n".join(out)+"\n")
PY
  fi
}

verify_funnel_external() {
  local url="$1" port="${2:-$GATEWAY_PORT}"
  have curl || return 0
  local attempt=0 max_attempts=2
  while [ "$attempt" -lt "$max_attempts" ]; do
    if curl -4 -fsSk --max-time 8 "$url/health" >/dev/null 2>&1; then
      say "tunnel: external https check ok"
      return 0
    fi
    note "tunnel: external check failed (TLS/connect), auto-restarting tailscaled (attempt $((attempt + 1))/$max_attempts)..."
    if have systemctl; then
      systemctl restart tailscaled 2>/dev/null || true
    elif have service; then
      service tailscaled restart 2>/dev/null || true
    fi
    sleep 10
    ts funnel --bg --yes "$port" >/dev/null 2>&1 || ts funnel --bg "$port" >/dev/null 2>&1 || true
    attempt=$((attempt + 1))
  done
  if curl -4 -fsSk --max-time 8 "$url/health" >/dev/null 2>&1; then
    say "tunnel: external https check ok"
    return 0
  fi
  note "tunnel: external check did not succeed after $max_attempts recovery attempts"
  return 1
}

map_dashboard() {
  ts "$1" --bg --yes --set-path=/dashboard "unix:$STATE_DIR/dashboard.sock" >/dev/null
}

cmd_funnel() {
  local port="${1:-$GATEWAY_PORT}"
  [ -n "$port" ] || die "MSE_PORT is not configured"
  have "$TS_BIN" || die "tailscale is not installed"
  ts funnel --bg --yes "$port" >/dev/null 2>&1 || ts funnel --bg "$port" || die "funnel did not turn on: check that Funnel is allowed in the tailnet ACL"
  local host url
  host="$(dns_name)"
  [ -n "$host" ] || die "tailscale did not report the node address (tailscale status --json)"
  url="https://$host"
  map_dashboard funnel
  write_state funnel "$port" "$url"
  verify_funnel_external "$url" "$port" || true
  say "$url"
}

cmd_serve() {
  local port="${1:-$GATEWAY_PORT}"
  [ -n "$port" ] || die "MSE_PORT is not configured"
  have "$TS_BIN" || die "tailscale is not installed"
  ts serve --bg --https=443 "http://127.0.0.1:$port" >/dev/null 2>&1 || ts serve --bg "http://127.0.0.1:$port" || die "serve did not turn on"
  local host url
  host="$(dns_name)"
  [ -n "$host" ] || die "tailscale did not report the node address"
  url="https://$host"
  map_dashboard serve
  write_state serve "$port" "$url"
  say "$url"
}

cmd_off() {
  have "$TS_BIN" || { say "tailscale is not installed"; return 0; }
  local port="${1:-$GATEWAY_PORT}"
  [ -n "$port" ] || die "MSE_PORT is not configured"
  ts funnel --bg --yes --set-path=/dashboard off >/dev/null 2>&1 || true
  ts funnel --bg "$port" off >/dev/null 2>&1 || ts funnel off >/dev/null 2>&1 || true
  ts serve --bg "$port" off >/dev/null 2>&1 || ts serve off >/dev/null 2>&1 || true
  write_state off "$port" ""
  say "funnel is off"
}

cmd_url() {
  if [ -f "$TUNNEL_BACKEND_FILE" ]; then
    local u
    u="$(python3 -c '
import json,sys
try: print(json.load(open(sys.argv[1])).get("url") or "")
except Exception: print("")
' "$TUNNEL_BACKEND_FILE")"
    if [[ "$u" == https://*.ts.net ]]; then printf '%s\n' "$u"; return 0; fi
  fi
  local env_u; env_u="$(env_get MSE_PUBLIC_URL)"
  if [[ "$env_u" == https://*.ts.net ]]; then printf '%s\n' "$env_u"; return 0; fi
  local host; host="$(dns_name)"
  [ -n "$host" ] && printf 'https://%s\n' "$host" || true
}

cmd_status() {
  local json=0
  for a in "$@"; do [ "$a" = "--json" ] && json=1; done
  local installed=0 running=0 backend="" url="" ip="" expiry=""
  have "$TS_BIN" && installed=1
  if [ "$installed" = "1" ]; then
    local raw; raw="$(ts status --json 2>/dev/null || true)"
    if [ -n "$raw" ]; then
      eval "$(printf '%s' "$raw" | python3 -c '
import json,sys,shlex
try: d=json.load(sys.stdin)
except Exception: d={}
self_=d.get("Self") or {}
print("running=%d" % (1 if d.get("BackendState")=="Running" else 0))
print("url=%s" % shlex.quote(("https://"+str(self_.get("DNSName") or "").rstrip(".")) if self_.get("DNSName") else ""))
ips=self_.get("TailscaleIPs") or []
print("ip=%s" % shlex.quote(str(ips[0]) if ips else ""))
print("expiry=%s" % shlex.quote(str(self_.get("KeyExpiry") or "")))
' 2>/dev/null || true)"
    fi
  fi
  local saved_backend="" saved_mode="" saved_url=""
  if [ -f "$TUNNEL_BACKEND_FILE" ]; then
    eval "$(python3 -c '
import json,sys,shlex
try: d=json.load(open(sys.argv[1]))
except Exception: d={}
print("saved_backend=%s" % shlex.quote(str(d.get("backend") or "")))
print("saved_mode=%s" % shlex.quote(str(d.get("mode") or "")))
print("saved_url=%s" % shlex.quote(str(d.get("url") or "")))
' "$TUNNEL_BACKEND_FILE" 2>/dev/null || true)"
  fi
  if [ "$saved_backend" = "tailscale" ]; then
    backend="$saved_mode"
    url="$saved_url"
  fi
  local stage days
  stage="$(python3 - "$expiry" <<'PY'
import sys,datetime
raw=(sys.argv[1] or "").strip()
if not raw or raw=="never":
    print(""); raise SystemExit
try:
    t=datetime.datetime.fromisoformat(raw.replace("Z","+00:00"))
except Exception:
    print(""); raise SystemExit
d=(t-datetime.datetime.now(datetime.timezone.utc)).days
if d<0: print("expired 0")
elif d<=7: print("7d %d"%d)
elif d<=30: print("30d %d"%d)
else: print(" %d"%d)
PY
)"
  if [ "$json" = "1" ]; then
    python3 - "$installed" "$running" "$backend" "$url" "$ip" "$expiry" "$GATEWAY_PORT" <<'PY'
import json,sys
installed,running,backend,url,ip,expiry,port=sys.argv[1:8]
print(json.dumps({"backend":"tailscale","installed":installed=="1","running":running=="1",
  "mode":backend or None,"url":url or None,"ip":ip or None,"expiry":expiry or None,
  "gateway_port":int(port) if port.isdigit() else None},indent=1))
PY
    return 0
  fi
  say "tailscale: $([ "$installed" = 1 ] && echo installed || echo no) · $([ "$running" = 1 ] && echo up || echo down)"
  say "mode:      ${backend:-none}"
  say "address:   ${url:-none}"
  say "ip:        ${ip:-none}"
  [ -n "$stage" ] && say "node key:  ${stage}"
  return 0
}

cmd_wait() {
  local timeout=60 quiet=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --timeout) timeout="$2"; shift 2 ;;
      --quiet) quiet=1; shift ;;
      *) shift ;;
    esac
  done
  local url; url="$(cmd_url)"
  [ -n "$url" ] || die "no address yet: run funnel/serve first"
  [ "$quiet" = "1" ] || note "waiting for $url/health (up to ${timeout}s)"
  local waited=0 step=3 body reason=""
  while [ "$waited" -lt "$timeout" ]; do
    if have curl; then
      if body="$(curl -4 -fsSk --max-time 8 "$url/health" 2>"$TMP_REASON")"; then
        case "$body" in
          *'"name"'*|*'"ok"'*|*'gateway'*)
            say "$url"
            return 0
            ;;
          *) reason="the address answers, but not like the gateway: ${body:0:80}" ;;
        esac
      else
        reason="$(tail -1 "$TMP_REASON" 2>/dev/null | cut -c1-160)"
      fi
    else
      die "curl is required to check the address"
    fi
    sleep "$step"
    waited=$((waited+step))
    if [ "$quiet" != "1" ] && [ "$waited" -lt "$timeout" ]; then
      printf '  … %ss: %s\n' "$waited" "${reason:-no answer yet}" >&2
    fi
  done
  note "the address $url did not answer within ${timeout}s"
  [ -n "$reason" ] && note "  last reason: $reason"
  case "$reason" in
    *"unexpected eof"*|*"handshake"*|*"certificate"*|*"SSL"*)
      note "  the tailnet certificate is not ready yet: allow Funnel for this node in the ACL, then"
      note "  run again:  mse-tunnel.sh wait --timeout 180"
      ;;
    *"refused"*|*"resolve"*|*"timed out"*)
      note "  the address does not reach this node: check that tailscale is up and the funnel is on"
      ;;
  esac
  return 1
}

cmd_funnel_reset() {
  local port="${1:-$GATEWAY_PORT}"
  [ -n "$port" ] || die "MSE_PORT is not configured"
  say "funnel reset: resetting serve and funnel mappings..."
  ts serve reset 2>/dev/null || true
  ts funnel --bg "$port" off 2>/dev/null || ts funnel off 2>/dev/null || true
  sleep 1
  ts funnel --bg --yes "$port" 2>/dev/null || ts funnel --bg "$port" 2>/dev/null || true
  if have systemctl; then
    say "restarting tailscaled to clear stale socket connections..."
    systemctl restart tailscaled 2>/dev/null || true
  fi
  local host; host="$(dns_name)"
  [ -n "$host" ] || return 1
  local url="https://$host"
  map_dashboard funnel || return 1
  write_state funnel "$port" "$url"
  say "funnel reset complete: $url"
}

log_to_router() {
  local msg="$1"
  local log_file="$STATE_DIR/mse-router.log"
  mkdir -p "$STATE_DIR" 2>/dev/null || true
  local ts
  ts="$(python3 -c 'import datetime; print(datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z"))' 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '[%s] [INFO] [watchdog] %s\n' "$ts" "$msg" >> "$log_file" 2>/dev/null || true
  say "tunnel watchdog: $msg"
}

cmd_watchdog() {
  local once=0 interval=60
  while [ $# -gt 0 ]; do
    case "$1" in
      --once) once=1; shift ;;
      --interval) interval="$2"; shift 2 ;;
      *) shift ;;
    esac
  done

  local watchdog_state_file="$STATE_DIR/watchdog.json"
  mkdir -p "$STATE_DIR" 2>/dev/null || true

  watchdog_step() {
    local port="${GATEWAY_PORT:-$(env_get MSE_PORT 8788)}"
    local mode
    mode="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("mode",""))' "$TUNNEL_BACKEND_FILE" 2>/dev/null || true)"
    [ "$mode" = "funnel" ] || return 0
    local prev_fails=0
    if [ -f "$watchdog_state_file" ]; then
      prev_fails="$(python3 -c 'import json,sys; print(int(json.load(open(sys.argv[1])).get("failures", 0)))' "$watchdog_state_file" 2>/dev/null || echo 0)"
    fi
    local now_ts
    now_ts="$(python3 -c 'import datetime; print(datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00","Z"))' 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)"

    local router_ok=1
    if have curl; then
      if ! curl -4 -fsS --max-time 5 "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
        router_ok=0
      fi
    fi

    local ts_ok=1
    if have "$TS_BIN"; then
      local status_json
      status_json="$(timeout 10 "$TS_BIN" status --json 2>/dev/null || true)"
      if [ -z "$status_json" ]; then
        ts_ok=0
      elif ! python3 -c 'import json,sys; s=json.load(sys.stdin); sys.exit(s.get("BackendState") != "Running" or not (s.get("Self") or {}).get("Online"))' <<<"$status_json"; then
        note "watchdog: Tailscale offline, preserving the tunnel while it reconnects"
        printf '{"status":"offline","failures":0,"at":"%s"}\n' "$now_ts" > "$watchdog_state_file"
        return 0
      fi
    fi

    local serve_ok=1
    if [ "$ts_ok" = "1" ] && have "$TS_BIN"; then
      local serve_status=""
      serve_status="$(ts serve status --json 2>/dev/null || ts serve status 2>/dev/null || true)"
      if [ -z "$serve_status" ] || ! echo "$serve_status" | grep -q "127.0.0.1:$port"; then
        serve_ok=0
      fi
    fi

    if [ "$ts_ok" = "0" ]; then
      note "watchdog: tailscaled daemon unresponsive -> restarting tailscaled"
      if have systemctl; then
        systemctl restart tailscaled 2>/dev/null || true
      elif have service; then
        service tailscaled restart 2>/dev/null || true
      fi
    elif [ "$serve_ok" = "0" ]; then
      note "watchdog: serve dropped -> restoring funnel on port $port"
      ts funnel --bg --yes "$port" >/dev/null 2>&1 || ts funnel --bg "$port" >/dev/null 2>&1 || true
    fi

    if [[ "${serve_status:-}" != *"dashboard.sock"* ]]; then
      map_dashboard funnel || true
    fi
    local prev_status="unknown"
    if [ -f "$watchdog_state_file" ]; then
      prev_status="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("status","unknown"))' "$watchdog_state_file" 2>/dev/null || echo unknown)"
    fi

    if [ "$router_ok" = "1" ] && [ "$ts_ok" = "1" ] && [ "$serve_ok" = "1" ]; then
      if [ "$prev_status" = "fail" ] || [ "$prev_status" = "down" ]; then
        log_to_router "tunnel watchdog: state changed (down -> up)"
      fi
      python3 - "$watchdog_state_file" "0" "ok" "$now_ts" <<'PY' 2>/dev/null || true
import json,sys
path,fails,status,at=sys.argv[1:5]
json.dump({"failures":int(fails),"status":status,"at":at}, open(path,"w"), indent=1)
PY
      return 0
    fi

    local fails=$((prev_fails + 1))
    if [ "$prev_status" = "ok" ]; then
      log_to_router "tunnel watchdog: state changed (up -> down)"
    fi
    python3 - "$watchdog_state_file" "$fails" "fail" "$now_ts" <<'PY' 2>/dev/null || true
import json,sys
path,fails,status,at=sys.argv[1:5]
json.dump({"failures":int(fails),"status":status,"at":at}, open(path,"w"), indent=1)
PY

    if [ "$fails" -ge 3 ]; then
      cmd_funnel_reset "$GATEWAY_PORT" >/dev/null 2>&1 || return 1
      log_to_router "tunnel watchdog: recovered"
      python3 - "$watchdog_state_file" "0" "recovered" "$now_ts" <<'PY' 2>/dev/null || true
import json,sys
path,fails,status,at=sys.argv[1:5]
json.dump({"failures":int(fails),"status":status,"recovered_at":at}, open(path,"w"), indent=1)
PY
    fi
  }

  if [ "$once" = "1" ]; then
    watchdog_step
    return 0
  fi

  while true; do
    watchdog_step || true
    sleep "$interval"
  done
}

cmd_doctor() {
  local json=0 log_file="${MSE_DOCTOR_LOG:-}"
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) json=1; shift ;;
      --log-file) log_file="$2"; shift 2 ;;
      *) shift ;;
    esac
  done

  local url; url="$(cmd_url)"
  [ -n "$url" ] || url="$(env_get MSE_PUBLIC_URL)"
  local backend="tailscale"
  local journal_logs=""
  if [ -n "$log_file" ] && [ -f "$log_file" ]; then
    journal_logs="$(cat "$log_file")"
  elif have journalctl; then
    journal_logs="$(journalctl -u tailscaled -n 250 --no-pager 2>/dev/null || true)"
  fi

  local serve_status=""
  if [ "$backend" = "tailscale" ] && have "$TS_BIN"; then
    serve_status="$(ts serve status --json 2>/dev/null || ts serve status 2>/dev/null || true)"
  fi

  JOURNAL_LOGS_RAW="$journal_logs" SERVE_STATUS_RAW="$serve_status" python3 - "$json" "$backend" "$url" "$GATEWAY_PORT" <<'PY'
import sys, json, socket, subprocess, re, urllib.parse, os

json_mode = (sys.argv[1] == "1")
backend = sys.argv[2]
url = sys.argv[3]
gateway_port = int(sys.argv[4]) if sys.argv[4].isdigit() else 0

domain = ""
if url:
    try:
        domain = urllib.parse.urlparse(url).netloc.split(':')[0]
    except Exception:
        domain = url.replace('https://','').replace('http://','').split('/')[0]

dns_v4, dns_v6 = [], []
if domain:
    try:
        for res in socket.getaddrinfo(domain, 443, socket.AF_INET):
            ip = res[4][0]
            if ip not in dns_v4: dns_v4.append(ip)
    except Exception:
        pass
    try:
        for res in socket.getaddrinfo(domain, 443, socket.AF_INET6):
            ip = res[4][0]
            if ip not in dns_v6: dns_v6.append(ip)
    except Exception:
        pass

http_ok = False
http_code = 0
latency = 0.0
http_err = ""
if url:
    health_url = url.rstrip('/') + '/health'
    try:
        proc = subprocess.run(
            ['curl', '-4', '-k', '-fsS', '-o', '/dev/null', '-w', '%{http_code}:%{time_total}', '--max-time', '6', health_url],
            capture_output=True, text=True, timeout=8
        )
        if proc.returncode == 0:
            parts = proc.stdout.strip().split(':')
            http_code = int(parts[0]) if parts[0].isdigit() else 200
            latency = float(parts[1]) if len(parts) > 1 else 0.0
            http_ok = (http_code == 200)
        else:
            http_err = proc.stderr.strip()[:100] or "connection failed"
    except Exception as e:
        http_err = str(e)

port_match = True
funnel_port = None
serve_raw = os.environ.get("SERVE_STATUS_RAW", "")
if serve_raw:
    m = re.findall(r'127\.0\.0\.1:([0-9]+)', serve_raw)
    if m:
        funnel_port = int(m[0])
        if gateway_port and funnel_port != gateway_port:
            port_match = False

journal_raw = os.environ.get("JOURNAL_LOGS_RAW", "")
drops = []
tls_eofs = []
if journal_raw:
    for line in journal_raw.splitlines():
        line_clean = line.strip()
        if "no rules matched" in line_clean:
            drops.append(line_clean)
        elif ("TLS" in line_clean or "handshake" in line_clean) and ("EOF" in line_clean or "eof" in line_clean) and "fd7a:" in line_clean:
            tls_eofs.append(line_clean)
        elif "TLS: EOF from fd7a:" in line_clean or "EOF from fd7a:" in line_clean:
            tls_eofs.append(line_clean)

ok = True
verdict = "healthy"
diagnosis = "All checks passed: DNS resolves, port matches, external 443 responds."
command = ""

if backend == "tailscale":
    has_drops = (len(drops) > 0 or len(tls_eofs) > 0)
    if has_drops or (port_match is False) or (not http_ok and has_drops):
        ok = False
        verdict = "ts.net edge is stale, run funnel reset"
        reasons = []
        if not port_match and funnel_port:
            reasons.append(f"funnel port ({funnel_port}) does not match router port ({gateway_port})")
        if drops:
            reasons.append(f"tailscaled log contains {len(drops)} 'no rules matched' drops")
        if tls_eofs:
            reasons.append(f"log contains {len(tls_eofs)} TLS EOF from proxy fd7a:")
        if not http_ok:
            reasons.append(f"external 443 not responding ({http_err or http_code})")
        diagnosis = "Edge cache issues detected: " + "; ".join(reasons)
        command = f"sudo mse-tunnel.sh funnel-reset {gateway_port}"
    elif not dns_v4 and not dns_v6 and domain:
        ok = False
        verdict = "DNS cannot resolve tunnel hostname"
        diagnosis = f"No A/AAAA records found for domain {domain}."
        command = f"sudo mse-tunnel.sh up && sudo mse-tunnel.sh funnel {gateway_port}"
    elif not http_ok:
        ok = False
        verdict = "External 443 not responding"
        diagnosis = f"Request to {url}/health returned {http_code or http_err}"
        command = f"sudo mse-tunnel.sh funnel-reset {gateway_port}"
    else:
        diagnosis = f"DNS A/AAAA healthy (v4: {len(dns_v4)}, v6: {len(dns_v6)}), 443 responded in {latency:.3f}s, ports match, zero drops."
else:
    ok = False
    verdict = "Tunnel not configured"
    diagnosis = "No active tunnel found."
    command = f"sudo mse-tunnel.sh funnel {gateway_port}"

result = {
    "ok": ok,
    "verdict": verdict,
    "diagnosis": diagnosis,
    "command": command,
    "backend": backend,
    "domain": domain,
    "url": url,
    "checks": {
        "dns_v4": dns_v4,
        "dns_v6": dns_v6,
        "http_443": http_ok,
        "http_code": http_code,
        "latency": latency,
        "port_match": port_match,
        "funnel_port": funnel_port,
        "router_port": gateway_port,
        "drops_count": len(drops),
        "tls_eof_count": len(tls_eofs),
    }
}

if json_mode:
    print(json.dumps(result, indent=2, ensure_ascii=False))
else:
    print("Tunnel Doctor:")
    print(f"  Backend:      {backend}")
    print(f"  Domain:       {domain or '—'}")
    print(f"  DNS A (v4):   {', '.join(dns_v4) if dns_v4 else ('none' if domain else '—')}")
    print(f"  DNS AAAA (v6):{', '.join(dns_v6) if dns_v6 else ('none' if domain else '—')}")
    lat_str = f" ({latency:.3f}s)" if http_ok else ""
    http_stat = f"{http_code} OK{lat_str}" if http_ok else f"FAIL ({http_err or http_code or 'no response'})"
    print(f"  Edge 443:     {http_stat}")
    if backend == "tailscale":
        pm_str = "OK" if port_match else f"MISMATCH (funnel={funnel_port}, router={gateway_port})"
        print(f"  Port match:   {pm_str}")
        print(f"  Log drops:    {len(drops)} 'no rules matched', {len(tls_eofs)} TLS EOF from fd7a:")
    print("  " + "-" * 56)
    print(f"  VERDICT:      {verdict}")
    print(f"  DIAGNOSIS:    {diagnosis}")
    if command:
        print(f"  FIX:          {command}")
PY
}

main() {
  local cmd="${1:-status}"; shift || true
  case "$cmd" in
    install) cmd_install ;;
    funnel-reset|reset) cmd_funnel_reset "${1:-$GATEWAY_PORT}" ;;
    watchdog) cmd_watchdog "$@" ;;
    doctor) cmd_doctor "$@" ;;
    notify) cmd_notify_bot "$*" ;;
    up) cmd_up "$@" ;;
    funnel) cmd_funnel "${1:-$GATEWAY_PORT}" ;;
    serve) cmd_serve "${1:-$GATEWAY_PORT}" ;;
    off) cmd_off "${1:-$GATEWAY_PORT}" ;;
    url) cmd_url ;;
    status|state) cmd_status "$@" ;;
    wait) cmd_wait "$@" ;;
    dns) dns_name ;;
    *) die "unknown command: $cmd (install|funnel-reset|watchdog|doctor|notify|up|funnel|serve|off|url|status|wait|dns)" ;;
  esac
}
main "$@"
