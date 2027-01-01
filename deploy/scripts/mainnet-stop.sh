#!/usr/bin/env bash
#
# Stop LIDEX public Mainnet services cleanly (reverse start order).
#
# This stops services only. It never deletes chain data, keys, or genesis.
#
# Usage:
#   sudo ./deploy/scripts/mainnet-stop.sh          # graceful stop
#   sudo ./deploy/scripts/mainnet-stop.sh --kill   # also kill stray processes
set -euo pipefail

COMET_HOME="/srv/lidex/mainnet/cometbft"
UNITS=(
  lidex-gateway-mainnet.service
  lidex-abci-mainnet.service
  lidex-cometbft-mainnet.service
)

if [[ "${1:-}" == "--kill" ]]; then
  echo "==> Killing stray LIDEX Mainnet processes"
  pkill -f "cometbft node --home $COMET_HOME" 2>/dev/null || true
  pkill -f 'src/abci/serve.js' 2>/dev/null || true
  pkill -f 'src/gateway.js' 2>/dev/null || true
  sleep 2
  pkill -9 -f "cometbft node --home $COMET_HOME" 2>/dev/null || true
fi

for unit in "${UNITS[@]}"; do
  if systemctl list-unit-files --no-legend "$unit" 2>/dev/null | grep -q .; then
    echo "==> Stopping $unit"
    systemctl stop "$unit" 2>/dev/null || true
  fi
done

echo ""
echo "==> Remaining processes"
pgrep -af cometbft || echo "    no cometbft processes"
pgrep -af 'abci/serve.js' || echo "    no ABCI processes"
pgrep -af 'src/gateway.js' || echo "    no gateway processes"

echo ""
echo "==> Ports 26656/26657/26658/7301/8081"
if ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE ':(26656|26657|26658|7301|8081)$'; then
  ss -ltnp 2>/dev/null | grep -E ':(26656|26657|26658|7301|8081)\b' || true
else
  echo "    all free"
fi

echo ""
echo "Chain data, keys and genesis were NOT touched."
