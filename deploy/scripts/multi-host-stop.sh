#!/usr/bin/env bash
#
# Stop the single-host multi-validator rehearsal for one network.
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

echo "==> Stopping LIDEX $NETWORK rehearsal instances"

# Reverse order: applications before consensus.
for ((i = COUNT; i >= 1; i--)); do
  systemctl stop "lidex-abci-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true
done
for ((i = COUNT; i >= 1; i--)); do
  systemctl stop "lidex-validator-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true
done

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
