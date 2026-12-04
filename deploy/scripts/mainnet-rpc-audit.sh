#!/usr/bin/env bash
# Read-only exercise of every RPC method the explorer calls.
# Run on the validator host. Reports OK / EMPTY / ERROR per method.
set -uo pipefail
RPC="http://127.0.0.1:7300"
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
for a in 0xc817e79Af44B5907354573031Ac70f6e13fBA55b \
         0x23b61180E15B77118D9f042729CD69Fd391f4B89 \
         0x9a23F1B2D90Dc58B68E31F7Cf0b477B0cB26985E \
         0xe4A668F6f491E7e2eeF5557616cec12d26B69401; do
  out=$(curl -s -m 10 -X POST "$RPC" -H 'content-type: application/json' \
        -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getCode\",\"params\":[\"$a\",\"latest\"]}")
  sz=$(printf '%s' "$out" | wc -c)
  if printf '%s' "$out" | grep -q '"result":"0x"'; then
    printf '%-46s *** NO CODE ***\n' "$a"
  else
    printf '%-46s code present (%s bytes)\n' "$a" "$sz"
  fi
done
