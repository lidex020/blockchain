#!/usr/bin/env bash
# Read-only exercise of every RPC method the explorer calls.
#
# Run on a validator host. The default target is the local gateway on 8081,
# which is the same path a browser takes: nginx -> gateway -> node. Auditing
# the node directly would skip the layer that has failed before.
#
#   bash deploy/scripts/mainnet-rpc-audit.sh
#   LIDEX_AUDIT_RPC=http://localhost:7300 bash deploy/scripts/mainnet-rpc-audit.sh
#
# Reports OK / EMPTY / ERROR per method and never writes to the chain.
set -uo pipefail
RPC="${LIDEX_AUDIT_RPC:-http://localhost:8081}"
ZERO="0x0000000000000000000000000000000000000000"

call() { # method params-json label
  local m="$1" p="$2" label="${3:-$1}"
  local out
  out=$(curl -s -m 10 -X POST "$RPC" -H 'content-type: application/json' \
        -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$m\",\"params\":$p}" 2>/dev/null)
  if [ -z "$out" ]; then printf '%-26s NO RESPONSE\n' "$label"; return; fi
  if printf '%s' "$out" | grep -q '"error"'; then
    printf '%-26s ERROR  %s\n' "$label" "$(printf '%s' "$out" | sed -e 's/.*"message":"//' -e 's/".*//' | head -c 110)"
    return
  fi
  local n
  n=$(printf '%s' "$out" | wc -c)
  if printf '%s' "$out" | grep -qE '"result":(null|\[\]|\{\}|"0x")'; then
    printf '%-26s EMPTY  (%s bytes)\n' "$label" "$n"
  else
    printf '%-26s OK     (%s bytes)\n' "$label" "$n"
  fi
}

echo "== node identity =="
call eth_chainId '[]'
call web3_clientVersion '[]'
call net_version '[]'
call net_peerCount '[]'

echo
echo "== status and parameters =="
call fs_status '[]'
call fs_params '[]'
call fs_genesis '[]'
call fs_supply '[]'
call fs_supplyAudit '[]'
call fs_stakingParams '[]'
call fs_rewards '[]'
call fs_evidence '[]'
call fs_mempool '[]'
call fs_rateLimitInfo '[]'
call fs_faucetStatus '[]'

echo
echo "== lists =="
call fs_validators '[]'
call fs_blocks '[{"count":5}]'
call fs_assets '[{"offset":0,"limit":10}]'
call fs_communityRound '[]'
call fs_communityClaims '[]'

echo
echo "== single-entity reads =="
call fs_account "[\"$ZERO\"]"
call fs_addressTransactions "[\"$ZERO\",{\"offset\":0,\"limit\":5}]"
call fs_asset "[\"$ZERO\"]"
call fs_validator "[\"$ZERO\"]"
call fs_delegations "[\"$ZERO\"]"
call fs_faucet "[\"$ZERO\"]"

echo
echo "== EVM reads =="
call eth_blockNumber '[]'
call eth_gasPrice '[]'
call eth_getBalance "[\"$ZERO\",\"latest\"]"
call eth_getCode "[\"$ZERO\",\"latest\"]"
call eth_getTransactionCount "[\"$ZERO\",\"latest\"]"

echo
echo "== system contracts (must all report code) =="
# Read the addresses from the node's own genesis rather than hardcoding them:
# a regenerated or differently-configured chain would otherwise be reported as
# broken when it is only different.
GENESIS_JSON=$(curl -s -m 10 -X POST "$RPC" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"fs_genesis","params":[]}')
CONTRACTS=$(printf '%s' "$GENESIS_JSON" | node -e '
let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", () => {
  let g;
  try { g = JSON.parse(raw); } catch { console.log(""); return; }
  const c = (g.result && g.result.system_contracts) || {};
  const pick = ["asset_registry", "erc20_factory", "erc721_factory", "erc1155_factory"];
  console.log(pick.filter((k) => /^0x[0-9a-fA-F]{40}$/.test(c[k] || "")).map((k) => k + "=" + c[k]).join(" "));
});' 2>/dev/null)

if [ -z "$CONTRACTS" ]; then
  echo "could not read system_contracts from fs_genesis"
else
  missing=0
  for pair in $CONTRACTS; do
    label="${pair%%=*}"
    addr="${pair#*=}"
    out=$(curl -s -m 10 -X POST "$RPC" -H 'content-type: application/json' \
          -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getCode\",\"params\":[\"$addr\",\"latest\"]}")
    if printf '%s' "$out" | grep -q '"result":"0x"'; then
      printf '%-18s %-44s *** NO CODE ***\n' "$label" "$addr"
      missing=$((missing + 1))
    else
      printf '%-18s %-44s %s bytes\n' "$label" "$addr" "$(printf '%s' "$out" | wc -c)"
    fi
  done
  [ "$missing" -eq 0 ] && echo "all system contracts have deployed bytecode" || echo "WARNING: $missing system contract(s) have no code"
fi

echo
echo "== summary =="
echo "A method that answers EMPTY is usually an empty collection on a young chain:"
echo "no evidence committed, no claims in this round, no registered asset at the"
echo "zero address. A method that answers ERROR is either disabled on this network"
echo "(the faucet is) or genuinely broken. Compare against a browser: the same"
echo "request should give the same answer through nginx."
