#!/usr/bin/env bash
#
# Stop the LIDEX Mainnet validator instances for one network.
#
# Stops services only. Chain data, keys and genesis are never deleted.
#
# Example:
#   sudo ./deploy/scripts/multi-host-stop.sh --network mainnet --validators 4
set -euo pipefail

NETWORK="mainnet"
COUNT=4
KILL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)    NETWORK="$2"; shift 2 ;;
    --validators) COUNT="$2"; shift 2 ;;
    --kill)       KILL=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

echo "==> Stopping LIDEX $NETWORK validator instances"

# The instance name is the directory under instances/ ("v1".."vN"); the network
# is part of the unit name, not the instance. Getting this backwards produces
# "lidex-validator-mainnet@mainnet-v1.service", which does not exist - and with
# errors suppressed that looks like a successful stop that stopped nothing.
# So resolve each unit name explicitly and refuse to report success on a name
# systemd does not know.
STOPPED=0
MISSING=0

stop_unit() {
  local unit="$1"
  if ! systemctl list-unit-files --no-legend "$unit" 2>/dev/null | grep -q .; then
    echo "!! $unit is not installed on this host" >&2
    MISSING=$((MISSING + 1))
    return 0
  fi
  local state
  state="$(systemctl is-active "$unit" 2>/dev/null || true)"
  systemctl stop "$unit" || { echo "!! failed to stop $unit" >&2; exit 1; }
  echo "    stopped $unit (was: ${state:-unknown})"
  STOPPED=$((STOPPED + 1))
}

# Reverse order: applications before consensus. Stopping consensus first would
# strand the ABCI apps with no CometBFT to serve, which is the frozen state this
# network was left in once already.
for ((i = COUNT; i >= 1; i--)); do
  stop_unit "lidex-abci-${NETWORK}@v$i.service"
done
for ((i = COUNT; i >= 1; i--)); do
  stop_unit "lidex-validator-${NETWORK}@v$i.service"
done

if (( MISSING > 0 )); then
  echo "" >&2
  echo "!! $MISSING unit name(s) did not exist for network '${NETWORK}'." >&2
  echo "!! Nothing was hidden: check the instance directories under /srv/lidex." >&2
fi

if [[ "$KILL" == "1" ]]; then
  echo "==> Killing stray processes"
  pkill -f "cometbft node --home /srv/lidex/$NETWORK/instances" 2>/dev/null || true
  pkill -f 'src/abci/serve.js' 2>/dev/null || true
  sleep 2
  pkill -9 -f "cometbft node --home /srv/lidex/$NETWORK/instances" 2>/dev/null || true
fi

echo ""
echo "==> Remaining LIDEX processes"
pgrep -af 'cometbft node' || echo "    none"
pgrep -af 'abci/serve.js' || echo "    none"

echo ""
echo "Chain data, keys and genesis were NOT touched."
