#!/usr/bin/env bash
#
# Add a swap file to a validator host.
#
# Four ABCI applications replaying a grown chain on one host reach several GB of
# resident memory, and this host had no swap at all: with nothing to page out,
# the kernel OOM killer simply shot processes, at different times of day, with no
# warning (three were killed on the same day this was noticed).
#
# Swap is not a fix for a memory leak or for under-provisioning. It is a cushion:
# it turns a hard kill into slowdown, which is recoverable and diagnosable, and
# it lets a restart survive the moment when several apps are rebuilding state at
# once.
#
# Idempotent: does nothing if the swap file already exists and is active.
#
# Example:
#   sudo ./deploy/scripts/mainnet-add-swap.sh --size 4G
set -euo pipefail

SIZE="4G"
SWAPFILE="/swapfile"
SWAPPINESS="10"

log()  { printf '==> %s\n' "$*"; }
ok()   { printf '    OK    %s\n' "$*"; }
warn() { printf '    WARN  %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --size)       SIZE="$2"; shift 2 ;;
    --swapfile)   SWAPFILE="$2"; shift 2 ;;
    --swappiness) SWAPPINESS="$2"; shift 2 ;;
    -h|--help)    sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ "$(id -u)" == "0" ]] || fail "must run as root"

log "current memory"
free -h | sed 's/^/    /'
echo ""

if swapon --show=NAME --noheadings 2>/dev/null | grep -qx "$SWAPFILE"; then
  ok "$SWAPFILE is already active; nothing to do"
  exit 0
fi

if [[ -e "$SWAPFILE" ]]; then
  # Existing but inactive: reuse it rather than reformatting over data.
  ok "$SWAPFILE exists but is not active; activating it"
else
  AVAIL_KB="$(df --output=avail -k "$(dirname "$SWAPFILE")" | tail -n1 | tr -d ' ')"
  WANT_KB="$(numfmt --from=iec "$SIZE" | awk '{print int($1/1024)}')"
  if (( AVAIL_KB < WANT_KB + 1048576 )); then
    fail "not enough disk for ${SIZE} plus 1G headroom (available $((AVAIL_KB / 1024))M)"
  fi
  ok "disk headroom is sufficient for $SIZE"

  log "creating $SWAPFILE ($SIZE)"
  # fallocate is fast but unsupported on some filesystems; fall back to dd.
  if ! fallocate -l "$SIZE" "$SWAPFILE" 2>/dev/null; then
    warn "fallocate unavailable; using dd (slower)"
    dd if=/dev/zero of="$SWAPFILE" bs=1M count=$((WANT_KB / 1024)) status=none
  fi
  chmod 600 "$SWAPFILE"
  mkswap "$SWAPFILE" >/dev/null
  ok "swap file created"
fi

swapon "$SWAPFILE"
ok "swap activated"

# vm.swappiness=10 keeps the kernel preferring page cache eviction over swapping
# live validator memory. The default of 60 on a database-ish workload trades
# disk I/O for memory it does not need to reclaim.
if ! grep -q "^vm.swappiness" /etc/sysctl.conf 2>/dev/null; then
  printf '\n# LIDEX validators: page out reluctantly, keep live process memory resident\nvm.swappiness=%s\n' "$SWAPPINESS" >> /etc/sysctl.conf
  sysctl -q -w "vm.swappiness=$SWAPPINESS"
  ok "vm.swappiness=$SWAPPINESS persisted to /etc/sysctl.conf"
else
  ok "vm.swappiness already configured"
fi

# Persist across reboots.
if ! grep -qE "^[[:space:]]*$SWAPFILE[[:space:]]" /etc/fstab 2>/dev/null; then
  printf '%s none swap sw 0 0\n' "$SWAPFILE" >> /etc/fstab
  ok "$SWAPFILE added to /etc/fstab"
else
  ok "$SWAPFILE already in /etc/fstab"
fi

echo ""
log "result"
free -h | sed 's/^/    /'
echo ""
echo "    Swap is a cushion, not capacity. If the OOM killer returns, the host"
echo "    is under-provisioned for four validators replaying a grown chain."
