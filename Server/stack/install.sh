#!/usr/bin/env bash
set -euo pipefail

REPO="${MSE_REPO:-i-execute/MSE}"
REF="${MSE_REF:-}"
SRC_DIR="${MSE_SRC_DIR:-}"
PREFIX="${MSE_PREFIX:-/opt/mse}"
ENV_DIR="${MSE_ENV_DIR:-/etc/mse}"
ENV_FILE="$ENV_DIR/mse.env"
STATE_DIR="${MSE_STATE_DIR:-/var/lib/mse}"
UNIT_DIR="${MSE_UNIT_DIR:-/etc/systemd/system}"
BIN_DIR="${MSE_BIN_DIR:-/usr/local/bin}"
ASSUME_YES=0
WITH_VENV=1
WITH_BOT=1
WITH_TUNNEL=1
DRY=0
UPDATE=0
NEW_PORTS=0

VERSION="${MSE_VERSION:-1.0.0}"
VERBOSE="${VERBOSE:-${MSE_VERBOSE:-0}}"

for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=1 ;;
    --update|--upgrade) UPDATE=1; ASSUME_YES=1 ;;
    --new-ports) NEW_PORTS=1 ;;
    --no-venv) WITH_VENV=0 ;;
    --no-bot) WITH_BOT=0 ;;
    --no-tunnel) WITH_TUNNEL=0 ;;
    --dry-run) DRY=1 ;;
    --verbose|-v) VERBOSE=1 ;;
    -h|--help)
      cat <<'HELP'
[ MSE ]  Gateway installer

Usage: install.sh [options]

  -y, --yes          Skip interactive credential prompts
  --update, --upgrade Update the code; keep settings and data
  --new-ports        Allocate new service ports
  --no-venv          Skip the Python virtual environment
  --no-bot           Skip Telegram bot setup
  --no-tunnel        Skip Tailscale tunnel setup
  --dry-run          Preview installation commands
  -v, --verbose      Request verbose output
  -h, --help         Show this help
HELP
      exit 0 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*" >&2; }
note() { printf '%s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
run() { if [ "$DRY" = "1" ]; then say "  [dry] $*"; else "$@"; fi; }

ensure_root() {
  if [ "$DRY" = "1" ]; then return 0; fi
  [ "$(id -u)" = "0" ] && return 0
  [ "${MSE_ALLOW_NONROOT:-0}" = "1" ] && return 0
  if have sudo; then
    say "root is needed for /opt/mse and systemd: re-running under sudo"
    exec sudo -E bash "$0" "$@"
  fi
  note "warning: no root and no sudo; continuing, but systemd units and /opt/mse may fail"
  note "warning: run the same command with sudo for a complete install"
}

valid_token() { [[ "$1" =~ ^[0-9]{5,}:[A-Za-z0-9_-]{30,}$ ]]; }
valid_owner() { [[ "$1" =~ ^[1-9][0-9]{0,18}$ ]]; }
valid_hash() { [[ "$1" =~ ^[0-9a-fA-F]{32}$ ]]; }
valid_tskey() { [[ "$1" =~ ^tskey-auth-[A-Za-z0-9_-]{10,}$ ]]; }

ask_one() {
  key="$1"; prompt="$2"; hint="$3"; validator="$4"; current="$5"
  if [ -n "$current" ] && "$validator" "$current"; then
    printf '%s\n' "$current"
    return 0
  fi
  [ -n "$current" ] && note "  $key in the settings does not look right: it will be asked again"
  tty_mode="$(stty -g)"
  trap 'stty "$tty_mode" <&3' EXIT
  stty -echo
  i=0
  while [ "$i" -lt 3 ]; do
    printf '  %s: ' "$prompt" >&2
    IFS= read -r answer || answer=""
    printf '\n' >&2
    if "$validator" "$answer"; then
      printf '%s\n' "$answer"
      return 0
    fi
    [ -n "$answer" ] && note "  that does not look like $hint"
    i=$((i + 1))
  done
  note "  three tries, nothing accepted for $key"
  printf '\n'
  return 1
}

first_run_dialogue() {
  local field label validator value
  while read -r field validator label; do
    if [ "$field" = MSE_TAILSCALE_KEY ]; then
      [ "$WITH_TUNNEL" = 1 ] || continue
    else
      [ "$WITH_BOT" = 1 ] || continue
    fi
    value="${!field:-$(env_get "$field")}"
    if ! "$validator" "$value"; then
      if [ "$ASSUME_YES" = 1 ] || [ "$DRY" = 1 ] || ! [ -t 3 ]; then
        note "Missing $label. Open mse to finish first setup."
        continue
      fi
      value="$(ask_one "$field" "$label" "a valid $label" "$validator" "$value" <&3)" || die "Invalid $label"
    fi
    printf -v "$field" '%s' "$value"
  done 3<&0 <<FIELDS
MSE_API_ID valid_owner api id
MSE_API_HASH valid_hash api hash
MSE_BOT_TOKEN valid_token bot token
MSE_OWNER_ID valid_owner user id
MSE_TAILSCALE_KEY valid_tskey tailscale auth key
FIELDS
}
PKG=""
pkg_manager() {
  for m in apt-get dnf yum apk zypper pacman; do have "$m" && { PKG="$m"; return 0; }; done
  return 1
}
pkg_install() {
  [ -z "$PKG" ] && return 1
  if [ "$DRY" = "1" ]; then say "  [dry] $PKG install $*"; return 0; fi
  case "$PKG" in
    apt-get)
      apt-get update -q 2>&1 | grep -E '^(Err|E:|W:)' | sed 's/^/  apt: /' || true
      DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "$@" >/dev/null 2>&1
      ;;
    dnf|yum) "$PKG" install -y -q "$@" >/dev/null 2>&1 ;;
    apk) apk add --quiet "$@" >/dev/null 2>&1 ;;
    zypper) zypper --quiet install -y "$@" >/dev/null 2>&1 ;;
    pacman) pacman -S --noconfirm --needed "$@" >/dev/null 2>&1 ;;
  esac
}

NODE_BIN=""
NODE_MAJOR=0
PY_BIN=""
find_node() {
  NODE_BIN="$(command -v node || true)"
  [ -n "$NODE_BIN" ] || return 1
  NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "$NODE_MAJOR" -ge 18 ]
}

install_deps() {
  pkg_manager || note "no known package manager: dependencies must already be in place"
  find_node || {
    say "  deps:      node is missing or older than 18; installing"
    if [ -n "$PKG" ]; then
      pkg_install ca-certificates curl git || true
      case "$PKG" in
        apt-get)
          if have curl; then
            curl -4 -fsSL "https://deb.nodesource.com/setup_20.x" -o /tmp/mse-nodesource.sh 2>/dev/null \
              && run bash /tmp/mse-nodesource.sh >/dev/null 2>&1 && run rm -f /tmp/mse-nodesource.sh || true
          fi
          pkg_install nodejs || true
          ;;
        *) pkg_install nodejs npm || pkg_install node || true ;;
      esac
    fi
    find_node || die "node 18+ could not be installed: install it and run this again"
  }
  say "  node:      $("$NODE_BIN" -v)"

  if [ "$WITH_BOT" = "1" ] && [ "$WITH_VENV" = "1" ]; then
    PY_BIN="$(command -v python3 || true)"
    if [ -z "$PY_BIN" ]; then
      say "  deps:      python3 is missing; installing"
      pkg_install python3 python3-venv python3-pip || pkg_install python3 || true
      PY_BIN="$(command -v python3 || true)"
    fi
    [ -n "$PY_BIN" ] || die "python3 could not be installed (needed by the bot; use --no-bot to skip it)"
    "$PY_BIN" -c 'import venv, ensurepip' >/dev/null 2>&1 || pkg_install python3-venv python3-pip || true
    say "  python:    $("$PY_BIN" -V 2>&1)"
  fi

  have curl || pkg_install curl || note "curl is missing: the tunnel and updates may not work"
  have git || pkg_install git || true
}

fetch_source() {
  TMP=""
  if [ -n "$SRC_DIR" ]; then
    SRC="$SRC_DIR"
    say "  code:      from $SRC (local)"
  else
    have git || die "git is required to fetch the code"
    TMP="$(mktemp -d)"
    URL="https://github.com/$REPO.git"
    say "  code:      $URL${REF:+ @ $REF}"
    if [ "$DRY" = "1" ]; then
      say "  [dry] git clone --depth 1 ${REF:+--branch $REF }$URL <tmp>/src"
      SRC="$(cd "$(dirname "$0")/../.." && pwd)"
    else
      git clone --depth 1 ${REF:+--branch "$REF"} "$URL" "$TMP/src" >/dev/null 2>&1 || die "could not clone $URL"
      SRC="$TMP/src"
    fi
  fi
  if [ -d "$SRC/Server" ]; then SRC="$SRC/Server"; fi
  if [ ! -f "$SRC/mse-router.js" ]; then
    found="$(find "$SRC" -maxdepth 3 -type f -name mse-router.js 2>/dev/null | head -1)"
    if [ -n "$found" ]; then SRC="$(dirname "$found")"; fi
  fi
  [ -f "$SRC/mse-router.js" ] || die "$SRC has no mse-router.js; this is not the MSE tree"
}

verify_instruction_registry() {
  local tree="$1"
  if ! "$NODE_BIN" -e '
    const root = require("node:path").resolve(process.argv[1]);
    require(root + "/instruction-registry.js").loadInstructionRegistry();
    require(root + "/instruction-request.js");
  ' "$tree" >/dev/null 2>&1; then
    die "incomplete or invalid instruction registry in $tree; use the complete MSE Server tree"
  fi
}

verify_install_paths() {
  if ! "$NODE_BIN" -e '
    const fs = require("node:fs"), path = require("node:path");
    function location(p) {
      p = path.resolve(p);
      try { return fs.realpathSync(p); }
      catch (e) {
        if (e.code !== "ENOENT" || path.dirname(p) === p) throw e;
        return path.join(location(path.dirname(p)), path.basename(p));
      }
    }
    function contains(a, b) {
      const rel = path.relative(a, b);
      return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
    }
    const source = location(process.argv[1]), target = location(process.argv[2]);
    if (contains(source, target) || contains(target, source)) process.exitCode = 1;
  ' "$SRC" "$PREFIX" >/dev/null 2>&1; then
    die "source and installation prefix overlap or cannot be resolved; choose separate directories"
  fi
}

gen_token() {
  if have openssl; then openssl rand -hex 24
  elif [ -n "$NODE_BIN" ]; then "$NODE_BIN" -e 'console.log(require("crypto").randomBytes(24).toString("hex"))'
  else head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}

env_get() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -1
}
env_set() {
  [ -f "$ENV_FILE" ] || return 0
  printf '%s' "$2" | "$NODE_BIN" "$PREFIX/stack/edit-env.js" "$ENV_FILE" set "$1"
}

free_port() {
  "$NODE_BIN" - "$1" <<'NODE'
const net = require('net');
const crypto = require('crypto');
const exclude = Number(process.argv[2]);
let attempts = 0;
function pick() {
  if (++attempts > 1000) { console.error('no free port found'); process.exit(1); }
  const port = crypto.randomInt(20000, 60001);
  if (port === exclude) return pick();
  const s = net.createServer();
  s.once('error', pick);
  s.listen(port, '127.0.0.1', () => s.close(() => console.log(port)));
}
pick();
NODE
}
valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 )); }

find_existing_ports() {
  local p_router="" p_upstream=""
  if [ -f "$ENV_FILE" ]; then
    p_router="$(env_get MSE_PORT)"
    p_upstream="$(env_get MSE_UPSTREAM_PORT)"
  fi

  local state_file="$STATE_DIR/state.json"
  if [ -f "$state_file" ]; then
    if [ -z "$p_router" ]; then
      p_router="$("$NODE_BIN" -e 'try { const s = JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const p = s.settings?.msePort || s.ports?.msePort || s.msePort || s.settings?.port || s.port || ""; if (p) console.log(p); } catch(e){}' "$state_file" 2>/dev/null || true)"
    fi
    if [ -z "$p_upstream" ]; then
      p_upstream="$("$NODE_BIN" -e 'try { const s = JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const p = s.settings?.upstreamPort || s.ports?.upstreamPort || s.upstreamPort || ""; if (p) console.log(p); } catch(e){}' "$state_file" 2>/dev/null || true)"
    fi
  fi

  local unit_file="$UNIT_DIR/mse-router.service"
  if [ -f "$unit_file" ]; then
    if [ -z "$p_router" ]; then
      p_router="$(grep -E 'MSE_PORT=' "$unit_file" 2>/dev/null | head -1 | sed -E 's/.*MSE_PORT=([0-9]+).*/\1/' || true)"
    fi
    if [ -z "$p_upstream" ]; then
      p_upstream="$(grep -E 'MSE_UPSTREAM_PORT=' "$unit_file" 2>/dev/null | head -1 | sed -E 's/.*MSE_UPSTREAM_PORT=([0-9]+).*/\1/' || true)"
    fi
  fi

  [ -n "$p_router" ] && [ -z "${MSE_PORT:-}" ] && MSE_PORT="$p_router" || true
  [ -n "$p_upstream" ] && [ -z "${MSE_UPSTREAM_PORT:-}" ] && MSE_UPSTREAM_PORT="$p_upstream" || true
  return 0
}

choose_ports() {
  if [ "$NEW_PORTS" = "1" ]; then
    say "  ports:     --new-ports specified, allocating fresh ports"
    MSE_PORT=""
    MSE_UPSTREAM_PORT=""
  else
    find_existing_ports
    MSE_PORT="${MSE_PORT:-$(env_get MSE_PORT)}"
    MSE_UPSTREAM_PORT="${MSE_UPSTREAM_PORT:-$(env_get MSE_UPSTREAM_PORT)}"
  fi
  if [ -n "$MSE_PORT" ]; then valid_port "$MSE_PORT" || die "invalid MSE_PORT"; MSE_PORT="$((10#$MSE_PORT))"; fi
  if [ -n "$MSE_UPSTREAM_PORT" ]; then valid_port "$MSE_UPSTREAM_PORT" || die "invalid MSE_UPSTREAM_PORT"; MSE_UPSTREAM_PORT="$((10#$MSE_UPSTREAM_PORT))"; fi
  if [ -n "$MSE_PORT" ]; then
    say "  ports:     reusing existing router port $MSE_PORT"
  else
    MSE_PORT="$(free_port "$MSE_UPSTREAM_PORT")"
    say "  ports:     allocated router port $MSE_PORT"
  fi
  if [ -n "$MSE_UPSTREAM_PORT" ]; then
    say "  ports:     reusing existing backend port $MSE_UPSTREAM_PORT"
  else
    MSE_UPSTREAM_PORT="$(free_port "$MSE_PORT")"
    say "  ports:     allocated backend port $MSE_UPSTREAM_PORT"
  fi
  [ "$MSE_PORT" != "$MSE_UPSTREAM_PORT" ] || die "router and backend ports must differ"
  MSE_ADMIN_PORT="$(env_get MSE_ADMIN_PORT)"
  if ! valid_port "$MSE_ADMIN_PORT" || [ "$MSE_ADMIN_PORT" = "$MSE_PORT" ] || [ "$MSE_ADMIN_PORT" = "$MSE_UPSTREAM_PORT" ]; then
    MSE_ADMIN_PORT="$(free_port "$MSE_PORT")"
    while [ "$MSE_ADMIN_PORT" = "$MSE_UPSTREAM_PORT" ]; do MSE_ADMIN_PORT="$(free_port "$MSE_PORT")"; done
  fi
}

write_env() {
  if [ -f "$ENV_FILE" ]; then
    say "  settings:  already there, keeping it ($ENV_FILE)"
    UPDATE=1
    return 0
  fi
  if [ "$DRY" = "1" ]; then say "  settings:  [dry] would create $ENV_FILE"; return 0; fi
  "$NODE_BIN" "$PREFIX/stack/edit-env.js" "$ENV_FILE" create <<ENV
MSE_PORT=${MSE_PORT}
MSE_HOST=127.0.0.1
MSE_PUBLIC_URL=
MSE_ADMIN_TOKEN=$(gen_token)
MSE_DAILY_QUOTA=${MSE_DAILY_QUOTA:-200}
MSE_ALLOW_ORIGINS=*
MSE_UPSTREAM_HOST=127.0.0.1
MSE_UPSTREAM_PORT=${MSE_UPSTREAM_PORT}
MSE_UPSTREAM_KEY=
AI_PROXY=${AI_PROXY:-}
MSE_MODEL=${MSE_MODEL:-}
MSE_TAILSCALE_KEY=${MSE_TAILSCALE_KEY:-}
MSE_TAILSCALE_HOSTNAME=${MSE_TAILSCALE_HOSTNAME:-mse-gateway}
MSE_TAILSCALE_TAGS=
MSE_BOT_TOKEN=${MSE_BOT_TOKEN:-}
MSE_OWNER_ID=${MSE_OWNER_ID:-}
MSE_API_ID=${MSE_API_ID:-}
MSE_API_HASH=${MSE_API_HASH:-}
MSE_OWNER_USERNAME=${MSE_OWNER_USERNAME:-}
MSE_EMOJI=${MSE_EMOJI:-0}
MSE_ADMIN_PORT=$MSE_ADMIN_PORT
MSE_ADMIN_URL=http://127.0.0.1:${MSE_ADMIN_PORT}
ENV
  say "  settings:  created ($ENV_FILE)"
}

merge_env_from_environment() {
  if [ "$DRY" = "1" ]; then return 0; fi
  [ -f "$ENV_FILE" ] || return 0
  for key in MSE_BOT_TOKEN MSE_OWNER_ID MSE_OWNER_USERNAME MSE_API_ID MSE_API_HASH MSE_TAILSCALE_KEY MSE_MODEL MSE_DAILY_QUOTA MSE_UPSTREAM_PORT MSE_PORT MSE_EMOJI AI_PROXY; do
    val="${!key:-}"
    [ -n "$val" ] || continue
    [ "$(env_get "$key")" = "$val" ] && continue
    env_set "$key" "$val"
    say "  settings:  $key taken from the environment"
  done
}

setup_bot_env() {
  [ "$WITH_BOT" = "1" ] || return 0
  if [ "$WITH_VENV" = "1" ]; then
    [ -x "$PREFIX/venv/bin/python" ] || run "$PY_BIN" -m venv "$PREFIX/venv"
    if [ "$DRY" = "0" ]; then
      "$PREFIX/venv/bin/pip" install --quiet --upgrade pip >/dev/null 2>&1 || true
      say "  bot:       installing Telethon and aiohttp"
      "$PREFIX/venv/bin/pip" install --quiet -r "$PREFIX/bot/requirements.txt" || die "could not install Telethon dependencies"
    fi
    say "  bot:       venv $PREFIX/venv"
  else
    say "  bot:       system python"
  fi
}

write_units() {
  have systemctl || { note "no systemctl: the router is not registered as a service"; return 0; }
  if [ "$DRY" != "0" ]; then say "  [dry] would write mse-router.service and mse-bot.service"; return 0; fi
  cat > $UNIT_DIR/mse-router.service <<UNIT
[Unit]
Description=MSE router (tailscale funnel -> local AI backend)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
Environment=HOME=$STATE_DIR
Environment=MSE_DATA_DIR=$STATE_DIR
Environment=MSE_STATE_DIR=$STATE_DIR
UnsetEnvironment=MSE_BOT_TOKEN MSE_API_HASH MSE_API_ID MSE_TAILSCALE_KEY
WorkingDirectory=$PREFIX
ExecStart=$NODE_BIN $PREFIX/mse-router.js
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=$STATE_DIR
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT
  local BOT_PYTHON="$PREFIX/venv/bin/python"
  [ "$WITH_VENV" = "1" ] || BOT_PYTHON="${PY_BIN:-/usr/bin/python3}"
  cat > $UNIT_DIR/mse-bot.service <<UNIT
[Unit]
Description=MSE telegram control panel (Telethon)
After=network-online.target mse-router.service
Wants=network-online.target mse-router.service

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
Environment=HOME=$STATE_DIR
Environment=MSE_DATA_DIR=$STATE_DIR
Environment=MSE_STATE_DIR=$STATE_DIR
Environment=MSE_ENV_FILE=$ENV_FILE
Environment=MSE_INSTALL_SCRIPT=$PREFIX/stack/install.sh
Environment=MSE_TUNNEL_SCRIPT=$BIN_DIR/mse-tunnel.sh
Environment=PYTHONPATH=$PREFIX
WorkingDirectory=$STATE_DIR
ExecStart=${BOT_PYTHON} -m bot.main
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=true
ProtectHome=read-only
ReadWritePaths=$ENV_DIR $STATE_DIR
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

  cat > "$UNIT_DIR/mse-dashboard.service" <<UNIT
[Unit]
Description=MSE Telegram Mini App
After=network-online.target mse-router.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
Environment=MSE_ENV_FILE=$ENV_FILE
Environment=MSE_DATA_DIR=$STATE_DIR
Environment=MSE_STATE_DIR=$STATE_DIR
Environment=MSE_INSTALL_SCRIPT=$PREFIX/stack/install.sh
Environment=MSE_TUNNEL_SCRIPT=$BIN_DIR/mse-tunnel.sh
Environment=PYTHONPATH=$PREFIX
WorkingDirectory=$STATE_DIR
ExecStart=$BOT_PYTHON -m bot.http_panel
Restart=always
RestartSec=10
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

  cat > $UNIT_DIR/mse-watchdog.service <<UNIT
[Unit]
Description=MSE tunnel auto-recovery watchdog
After=network-online.target mse-router.service
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=-$ENV_FILE
UnsetEnvironment=MSE_API_HASH MSE_BOT_TOKEN MSE_ADMIN_TOKEN
Environment=HOME=$STATE_DIR
Environment=MSE_DATA_DIR=$STATE_DIR
Environment=MSE_STATE_DIR=$STATE_DIR
WorkingDirectory=$PREFIX
ExecStart=$PREFIX/stack/mse-tunnel.sh watchdog --once
UNIT

  cat > $UNIT_DIR/mse-watchdog.timer <<UNIT
[Unit]
Description=Run MSE tunnel watchdog every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min

[Install]
WantedBy=timers.target
UNIT
}

prepare_data_dir() {
  [ "$DRY" = "1" ] && { say "  [dry] data directory $STATE_DIR (mode 700)"; return 0; }
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR" 2>/dev/null || true
  if [ -f "$PREFIX/default.vault" ] && [ ! -f "$STATE_DIR/default.vault" ]; then
    mv "$PREFIX/default.vault" "$STATE_DIR/default.vault" && chmod 600 "$STATE_DIR/default.vault" 2>/dev/null || true
    say "  data:      the vault moved to $STATE_DIR/default.vault"
  fi
  say "  data:      $STATE_DIR (mode 700)"
}

start_services() {
  have systemctl || return 0
  run systemctl daemon-reload
  run systemctl enable mse-router.service >/dev/null 2>&1 || true
  run systemctl restart mse-router.service || note "mse-router did not start: journalctl -u mse-router -n 40"
  if [ "$DRY" = "1" ]; then
    say "  [dry] would check router health"
    return 0
  fi
  if have curl; then
    ready=0
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
      if curl -4 -fsS "http://127.0.0.1:${MSE_PORT}/health" >/dev/null 2>&1; then ready=1; break; fi
      sleep 1
    done
    if [ "$ready" = "1" ]; then
      say "  router:    http://127.0.0.1:${MSE_PORT}/health answers"
    else
      note "the router did not answer on 127.0.0.1:${MSE_PORT} after 15 s"
      note "look at it with:  journalctl -u mse-router -n 40 --no-pager"
      note "restart it with:  sudo mse  ->  Services & maintenance  ->  Service control & logs  ->  Restart mse-router"
    fi
  fi
  run systemctl enable mse-watchdog.timer >/dev/null 2>&1 || true
  run systemctl restart mse-watchdog.timer >/dev/null 2>&1 || true
}

wait_for_router() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    curl -4 -fsS "http://127.0.0.1:${MSE_PORT}/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 0
}

setup_tunnel() {
  [ "$WITH_TUNNEL" = "1" ] || return 0
  if [ "$DRY" = "1" ]; then say "  [dry] tailscale install / up / funnel / wait for the url"; return 0; fi
  have mse-tunnel.sh || { note "mse-tunnel.sh is not in PATH: skipping the tunnel"; return 0; }

  if ! have tailscale; then
    say "  tunnel:    installing tailscale"
    if [ "$PKG" = "apt-get" ] && have curl; then
      distro="$(. /etc/os-release 2>/dev/null && echo "$ID")"
      codename="$(. /etc/os-release 2>/dev/null && echo "$VERSION_CODENAME")"
      if [ -n "$distro" ] && [ -n "$codename" ]; then
        curl -4 -fsSL "https://pkgs.tailscale.com/stable/$distro/$codename.noarmor.gpg" \
          | tee /usr/share/keyrings/tailscale-archive-keyring.gpg >/dev/null 2>&1 || true
        echo "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/$distro $codename main" \
          > /etc/apt/sources.list.d/tailscale.list
        apt-get update -q -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/tailscale.list \
          -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 >/dev/null 2>&1 || true
        DEBIAN_FRONTEND=noninteractive apt-get install -y -q tailscale >/dev/null 2>&1 || true
      fi
    else
      pkg_install tailscale || true
    fi
  fi
  if have tailscale; then
    say "  tunnel:    tailscale $(tailscale version 2>/dev/null | head -1)"
  else
    note "tailscale could not be installed: the tunnel stays off (https://tailscale.com/download)"
    return 0
  fi

  key="$(env_get MSE_TAILSCALE_KEY)"
  if [ -z "$key" ]; then
    note "no tailscale key: the tunnel stays down, the router answers on 127.0.0.1 only"
    note "  add it later:  sudo mse  ->  Connections & limits  ->  Gateway domain  ->  Tailscale Funnel   (or MSE_TAILSCALE_KEY=tskey-auth-... then --update)"
    return 0
  fi

  say "  tunnel:    tailscale up"
  MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh up \
    || note "tailscale up failed: the panel shows why (Connections & limits -> Gateway domain -> Status)"

  say "  tunnel:    funnel -> 127.0.0.1:${MSE_PORT}"
  url=""
  i=0
  while [ "$i" -lt 3 ]; do
    url="$(MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh funnel "${MSE_PORT}" 2>/dev/null | tail -1 || true)"
    case "$url" in https://*) break ;; esac
    i=$((i + 1))
    sleep 2
  done
  case "$url" in
    https://*)
      env_set MSE_PUBLIC_URL "$url"
      say "  tunnel:    $url"
      if have curl; then
        for attempt in 1 2; do
          if curl -4 -fsSk --max-time 8 "$url/health" >/dev/null 2>&1; then break; fi
          note "external curl check failed (TLS/connect), restarting tailscaled (attempt $attempt/2)..."
          if have systemctl; then
            systemctl restart tailscaled >/dev/null 2>&1 || true
          elif have service; then
            service tailscaled restart >/dev/null 2>&1 || true
          fi
          sleep 10
          MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh funnel "${MSE_PORT}" >/dev/null 2>&1 || true
        done
      fi
      say "  tunnel:    waiting for https from the outside (up to 60s)"
      if MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh wait --timeout 60 --quiet; then
        fresh="$(MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh url 2>/dev/null | tail -1 || true)"
        case "$fresh" in
          https://*) url="$fresh"; env_set MSE_PUBLIC_URL "$url" ;;
        esac
        say "  tunnel:    https answers from the outside"
      else
        note "the address does not answer from the outside yet"
        note "  this is usually the tailnet certificate: allow Funnel for this node, then  mse-tunnel.sh wait --timeout 180"
        note "  the panel repeats it in one step: sudo mse -> Connections & limits -> Gateway domain -> Status"
      fi
      PUBLIC_URL_SET=1
      ;;
    *)
      note "funnel did not report an address: allow Funnel for this node in the tailnet ACL"
      note "  the panel does the same in one step: sudo mse -> Connections & limits -> Gateway domain -> Tailscale Funnel"
      ;;
  esac
}

restart_router_after_tunnel() {
  [ "${PUBLIC_URL_SET:-0}" = "1" ] || return 0
  have systemctl || return 0
  say "  router:    restarting to pick up the public address"
  run systemctl restart mse-router.service || note "mse-router did not restart: journalctl -u mse-router -n 40"
  if have curl; then
    ok=0
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      if curl -4 -fsS "http://127.0.0.1:${MSE_PORT}/health" >/dev/null 2>&1; then ok=1; break; fi
      sleep 1
    done
    [ "$ok" = "1" ] && say "  router:    answers, with the address in /health" \
                    || note "the router does not answer after the restart: journalctl -u mse-router -n 40"
  fi
}

final_report() {
  [ "$DRY" = "1" ] && return 0
  have systemctl || return 0
  say ""
  for unit in mse-router mse-bot mse-dashboard; do
    [ "$unit" != "mse-router" ] && [ "$WITH_BOT" != "1" ] && continue
    state="$(systemctl is-active "$unit" 2>/dev/null || echo unknown)"
    if [ "$state" = "active" ]; then
      say "  $unit: active"
    elif [ "$unit" = "mse-bot" ] && [ -z "$(env_get MSE_BOT_TOKEN)" ]; then
      say "  $unit: off (no token: add it with sudo mse -> Bot token)"
    else
      note "$unit: $state; journalctl -u $unit -n 40 --no-pager"
    fi
  done
  if [ "$WITH_TUNNEL" = "1" ] && have mse-tunnel.sh; then
    status="$(MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" mse-tunnel.sh status --json 2>/dev/null || true)"
    case "$status" in
      *'"url": null'* | *'"url":null'* | "")
        note "tunnel: no address yet (mse -> Connections & limits -> Gateway domain -> Tailscale Funnel)"
        ;;
      *)
        say "  tunnel: address in place"
        ;;
    esac
  fi
}

ensure_root "$@"
if [ -t 2 ]; then
  say "╭─────╮"
  say "  MSE    Gateway installer · $VERSION"
  say "╰─────╯"
else
  say "MSE $VERSION · installer"
fi
say "  prefix:    $PREFIX"
say "  settings:  $ENV_FILE"
say "  state:     $STATE_DIR"
if [ "$UPDATE" = "1" ]; then say "  mode:      update (settings and state are kept)"; fi

install_deps
fetch_source
if [ "$DRY" = "0" ] || [ -n "$SRC_DIR" ]; then verify_install_paths; fi
verify_instruction_registry "$SRC"

run mkdir -p "$PREFIX" "$ENV_DIR" "$STATE_DIR" "$PREFIX/logs" "$UNIT_DIR" "$BIN_DIR"
if [ "$UPDATE" = "1" ] && [ "$DRY" = "0" ]; then
  find "$PREFIX" -mindepth 1 -maxdepth 1 ! -name venv ! -name logs -exec rm -rf {} + 2>/dev/null || true
fi
run cp -r "$SRC/." "$PREFIX/"
if [ "$DRY" = "0" ]; then verify_instruction_registry "$PREFIX"; fi
run chmod 755 "$PREFIX/stack/mse-tunnel.sh" "$PREFIX/stack/install.sh"
run ln -sf "$PREFIX/stack/mse-tunnel.sh" "$BIN_DIR/mse-tunnel.sh"
say "  code:      installed into $PREFIX"

first_run_dialogue
choose_ports
write_env
merge_env_from_environment
if [ "$DRY" = "0" ]; then
  "$NODE_BIN" "$PREFIX/stack/edit-env.js" "$ENV_FILE" unset MSE_TGCLOUD_TOKEN
  env_set MSE_ADMIN_PORT "$MSE_ADMIN_PORT"
  env_set MSE_ADMIN_URL "http://127.0.0.1:${MSE_ADMIN_PORT}"
fi
setup_bot_env
prepare_data_dir
write_units
start_services

if [ "$DRY" = "0" ]; then
  rm -f "$PREFIX/stack/tui.py" 2>/dev/null || true
  cat > "$BIN_DIR/mse" <<PANEL
#!/bin/sh
export MSE_PREFIX="$PREFIX" MSE_UNIT_DIR="$UNIT_DIR" MSE_ENV_DIR="$ENV_DIR" MSE_BIN_DIR="$BIN_DIR" MSE_ENV_FILE="$ENV_FILE" MSE_STATE_DIR="$STATE_DIR" MSE_TUNNEL_SCRIPT="$BIN_DIR/mse-tunnel.sh"
exec "${PY_BIN:-python3}" "$PREFIX/stack/mse_setup.py" "\$@"
PANEL
  chmod 755 "$BIN_DIR/mse"
fi
say "  panel:     sudo mse"

if [ "$DRY" = 0 ] && [ "$WITH_BOT" = 1 ] && have systemctl; then
  if valid_token "$(env_get MSE_BOT_TOKEN)" && valid_owner "$(env_get MSE_OWNER_ID)" &&
     valid_owner "$(env_get MSE_API_ID)" && valid_hash "$(env_get MSE_API_HASH)"; then
    systemctl enable mse-bot.service mse-dashboard.service >/dev/null 2>&1 || true
    systemctl restart mse-bot.service || note "Open mse and check Services & maintenance > Service control & logs"
    systemctl restart mse-dashboard.service || note "Open mse and check Services & maintenance > Service control & logs"
  else
    note "Open mse to finish Telegram setup."
  fi
fi

setup_tunnel
restart_router_after_tunnel

if [ "$DRY" = "0" ]; then
  printf '%s\n' "$VERSION" > "$PREFIX/VERSION" 2>/dev/null || true
fi

if [ -n "${TMP:-}" ]; then rm -rf "$TMP"; fi

final_summary() {
  local bot_status="disabled"
  if [ "$WITH_BOT" != "1" ]; then
    bot_status="disabled"
  elif [ -z "$(env_get MSE_BOT_TOKEN)" ] || [ "$(env_get MSE_BOT_TOKEN)" = "skip" ]; then
    bot_status="disabled (no token)"
  elif have systemctl && [ "$(systemctl is-active mse-bot.service 2>/dev/null || echo unknown)" = "active" ]; then
    bot_status="active"
  elif [ -n "$(env_get MSE_BOT_TOKEN)" ]; then
    bot_status="configured"
  else
    bot_status="disabled (no token)"
  fi

  local tunnel_status="disabled"
  local pub_url; pub_url="$(env_get MSE_PUBLIC_URL)"
  if [[ "$pub_url" == https://*.ts.net ]]; then
    tunnel_status="ts ($pub_url)"
  elif [ "$WITH_TUNNEL" = "1" ] && [ -n "$(env_get MSE_TAILSCALE_KEY)" ] && [ "$(env_get MSE_TAILSCALE_KEY)" != "skip" ]; then
    tunnel_status="configured"
  fi

  echo "MSE $VERSION installed"
  echo "router: http://127.0.0.1:${MSE_PORT:-8787}"
  echo "bot: $bot_status"
  echo "tunnel: $tunnel_status"
  echo "done: manage with sudo mse"
}

final_report
final_summary
