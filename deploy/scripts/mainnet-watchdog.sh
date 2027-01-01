#!/usr/bin/env bash
#
# LIDEX Mainnet liveness watchdog.
#
# Answers one question that mainnet-health.sh does not: is the chain still
# MOVING? mainnet-health.sh reports the current height, so a chain frozen at
# height 8286 for 30 hours printed exactly the same thing as a healthy one.
# This script remembers the last height it saw and how long ago that was, and
# fails when the height has stopped advancing.
#
# Why this exists: on 2026-12-04 08:40:11 all four validator units received a
# clean stop (ExecMainStatus=0). Nothing restarted them, nothing alerted, and
# the ABCI apps kept serving their recovered state, so the explorer showed a
# plausible frozen number for 30 hours. A clock-based or state-based check
# catches that in minutes; a "is the port open" check never does.
#
# Modes:
#   (default)  report only. Never starts, stops or mutates a service.
#   --repair   additionally START any validator unit that systemd reports as
#              inactive/failed. Never stops anything, never touches data.
#
# Exit codes: 0 = healthy, 1 = degraded or frozen, 2 = cannot determine.
#
# Usage:
#   sudo ./deploy/scripts/mainnet-watchdog.sh
#   sudo ./deploy/scripts/mainnet-watchdog.sh --repair
#
# Deliberate maintenance: if you are intentionally stopping validators, stop
# the timer first (systemctl stop lidex-watchdog-mainnet.timer) or the --repair
# mode will fight you. That is why repair is opt-in and off by default.
set -uo pipefail

NETWORK="mainnet"
BASE_DIR=""
REPAIR=0
MAX_STALL_SECONDS="${LIDEX_MAX_STALL_SECONDS:-120}"
STATE_DIR="${LIDEX_WATCHDOG_STATE_DIR:-/var/lib/lidex/watchdog}"
ALERT_WEBHOOK="${LIDEX_ALERT_WEBHOOK:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network) NETWORK="$2"; shift 2 ;;
    --base-dir) BASE_DIR="$2"; shift 2 ;;
    --max-stall) MAX_STALL_SECONDS="$2"; shift 2 ;;
    --repair) REPAIR=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"
instances="$BASE_DIR/instances"
state_file="$STATE_DIR/height-${NETWORK}.state"

problems=()
note() { printf '%s\n' "$*"; }
problem() { problems+=("$*"); printf 'PROBLEM: %s\n' "$*" >&2; }

if [[ ! -d "$instances" ]]; then
  echo "CANNOT DETERMINE: no instances at $instances" >&2
  exit 2
fi

# --- 1. Are the validator units even supposed to be running? ----------------
# Walk the instance directories that exist rather than assuming a count, so a
# 3-validator host does not report a phantom missing unit.
count=0
for dir in "$instances"/v*; do
  [[ -d "$dir" ]] || continue
  idx="$(basename "$dir")"
  v_unit="lidex-validator-${NETWORK}@${idx}.service"
  a_unit="lidex-abci-${NETWORK}@${idx}.service"
  v_state="$(systemctl is-active "$v_unit" 2>/dev/null || true)"
  a_state="$(systemctl is-active "$a_unit" 2>/dev/null || true)"
  count=$((count + 1))

  if [[ "$v_state" != "active" ]]; then
    problem "$v_unit is '$v_state', not active (chain cannot reach quorum without it)"
    if [[ "$REPAIR" == "1" ]]; then
      if systemctl is-enabled "$v_unit" 2>/dev/null | grep -q masked; then
        problem "$v_unit is masked; refusing to unmask automatically - that is an operator decision"
      else
        note "  repairing: starting $v_unit"
        systemctl start "$v_unit" && note "  started $v_unit" || problem "failed to start $v_unit"
      fi
    fi
  fi
  # An ABCI unit that is down is a correctable fault too: CometBFT cannot commit
  # without its app, so a dead app looks like a dead validator from outside.
  if [[ "$a_state" != "active" ]]; then
    problem "$a_unit is '$a_state', not active"
    if [[ "$REPAIR" == "1" ]]; then
      note "  repairing: starting $a_unit"
      systemctl start "$a_unit" && note "  started $a_unit" || problem "failed to start $a_unit"
    fi
  fi
done

if [[ "$count" -eq 0 ]]; then
  echo "CANNOT DETERMINE: no instance directories under $instances" >&2
  exit 2
fi

# --- 2. Is the height advancing? -------------------------------------------
# v1's RPC port, read from its own instance.env so ports stay defined once.
rpc_port=""
if [[ -f "$instances/v1/instance.env" ]]; then
  # shellcheck disable=SC1090
  rpc_port="$(sed -n 's/^LIDEX_RPC_PORT=//p' "$instances/v1/instance.env" | head -n1)"
fi

if [[ -z "$rpc_port" ]]; then
  echo "CANNOT DETERMINE: could not read LIDEX_RPC_PORT from $instances/v1/instance.env" >&2
  exit 2
fi

height="$(curl -fsS --max-time 5 "http://127.0.0.1:$rpc_port/status" 2>/dev/null \
  | grep -o '"latest_block_height":"[0-9]*"' | head -n1 | grep -o '[0-9]*')"

if [[ -z "$height" ]]; then
  problem "CometBFT RPC on 127.0.0.1:$rpc_port is not answering; chain state unknown"
  problem "peer count and height both unavailable, which is what a stopped validator looks like"
  exit 1
fi

now="$(date +%s)"
mkdir -p "$STATE_DIR"

prev_height=""
prev_epoch=""
if [[ -f "$state_file" ]]; then
  # shellcheck disable=SC1090
  prev_height="$(sed -n 's/^height=//p' "$state_file" | head -n1)"
  prev_epoch="$(sed -n 's/^epoch=//p' "$state_file" | head -n1)"
fi

printf 'height=%s\nepoch=%s\n' "$height" "$now" > "$state_file"

note "instances   $count"
note "height      $height"
note "rpc port    $rpc_port"

if [[ -z "$prev_height" || -z "$prev_epoch" ]]; then
  note "baseline    recorded first reading, nothing to compare yet"
else
  stalled=$(( now - prev_epoch ))
  note "previous    $prev_height (${stalled}s ago)"
  # Backwards must be tested BEFORE "not advanced": a lower height also
  # satisfies "-le", so testing <= first reports a chain that lost blocks as
  # merely unchanged. Querying a different node than last time can also produce
  # this, which is a reporting fault and equally worth knowing about.
  if [[ "$height" -lt "$prev_height" ]]; then
    problem "height went backwards ($prev_height -> $height); this needs a human, not a restart"
  elif [[ "$height" -eq "$prev_height" ]]; then
    if [[ "$stalled" -gt "$MAX_STALL_SECONDS" ]]; then
      problem "height has not advanced in ${stalled}s (stuck at $height, limit ${MAX_STALL_SECONDS}s)"
      problem "this is the signature of a stopped validator set, not a slow block"
    else
      note "note        height unchanged but only ${stalled}s elapsed, under the ${MAX_STALL_SECONDS}s limit"
    fi
  fi
fi

# --- 3. Report and alert ----------------------------------------------------
if [[ ${#problems[@]} -eq 0 ]]; then
  echo "OK: chain $NETWORK is healthy at height $height with $count instances active"
  exit 0
fi

echo ""
echo "DEGRADED: ${#problems[@]} problem(s) on $NETWORK"
for p in "${problems[@]}"; do echo "  - $p"; done

if [[ -n "$ALERT_WEBHOOK" ]]; then
  # Fire-and-forget: a failing alert transport must not mask the real problem,
  # and the exit code below is what the systemd unit reports either way.
  payload="$(printf '{"network":"%s","height":"%s","problems":%s}' \
    "$NETWORK" "$height" \
    "$(printf '%s\n' "${problems[@]}" | sed 's/\\/\\\\/g; s/"/\\"/g; s/^/"/; s/$/",/' | tr -d '\n' | sed 's/,$//' | sed 's/^/[/; s/$/]/')")"
  curl -fsS --max-time 8 -X POST -H 'Content-Type: application/json' \
    -d "$payload" "$ALERT_WEBHOOK" >/dev/null 2>&1 \
    && note "alert posted to webhook" \
    || note "warning: alert webhook did not accept the payload"
fi

exit 1
