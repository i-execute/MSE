#!/usr/bin/env bash
set -euo pipefail

: "${MSE_UNATTENDED:=}"

REPO="${MSE_REPO:-i-execute/MSE}"
REF="${MSE_REF:-main}"
say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

self_dir="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo .)"
for candidate in "$self_dir/../Server/stack/install.sh" "$self_dir/Server/stack/install.sh"; do
  if [ -f "$candidate" ]; then
    exec bash "$candidate" "$@"
  fi
done

have curl || { pkg=apt-get; have dnf && pkg=dnf; have apk && pkg=apk; "$pkg" install -y curl >/dev/null 2>&1 || true; }
have curl || die "curl is required (and could not be installed)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -4 -fsSL "https://raw.githubusercontent.com/$REPO/$REF/Server/stack/install.sh" -o "$TMP/install.sh" \
  || die "could not download the installer from $REPO@$REF"

if [ -t 1 ] && [ -r /dev/tty ]; then
  exec bash "$TMP/install.sh" "$@" < /dev/tty
fi
exec bash "$TMP/install.sh" "$@" < /dev/null
