#!/usr/bin/env bash
#
# Back up the identity material for a Mainnet validator set.
#
# The consensus keys in ceremony/ are the validator set for chain 72122. They
# cannot be regenerated: losing them means the chain can never produce another
# block, because the genesis validator set names exactly those four keys. This
# produces a single encrypted archive that can rebuild the identity side of a
# deployment on a replacement host.
#
# The archive holds PRIVATE KEYS, so it is encrypted with openssl AES-256-CBC
# (PBKDF2, 200k iterations) and must be moved off this host. A backup on the
# same disk as the keys it protects does not survive the failure it is meant to
# cover.
#
# Non-destructive: reads the deployment, writes only the --out archive.
#
# Example:
#   sudo ./deploy/scripts/mainnet-backup-keys.sh \
#     --out /root/lidex-mainnet-keys-$(date +%Y%m%d).tar.enc
#
#   # prove an existing backup decrypts and contains what it should
#   sudo ./deploy/scripts/mainnet-backup-keys.sh --verify \
#     /root/lidex-mainnet-keys-20261202.tar.enc
set -euo pipefail

NETWORK="mainnet"
BASE_DIR=""
OUT=""
VERIFY=""
PASSPHRASE_FILE=""

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }
log()  { printf '==> %s\n' "$*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)         NETWORK="$2"; shift 2 ;;
    --base-dir)        BASE_DIR="$2"; shift 2 ;;
    --out)             OUT="$2"; shift 2 ;;
    --passphrase-file) PASSPHRASE_FILE="$2"; shift 2 ;;
    --verify)          VERIFY="$2"; shift 2 ;;
    -h|--help)         sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"

command -v openssl >/dev/null 2>&1 || fail "openssl not found"
command -v tar     >/dev/null 2>&1 || fail "tar not found"

# ------------------------------------------------------------------ passphrase
read_passphrase() {
  if [[ -n "$PASSPHRASE_FILE" ]]; then
    [[ -f "$PASSPHRASE_FILE" ]] || fail "no such passphrase file: $PASSPHRASE_FILE"
    PASSPHRASE="$(cat "$PASSPHRASE_FILE")"
    return
  fi
  [[ -t 0 ]] || fail "no terminal for a passphrase prompt; use --passphrase-file"
  read -rsp "Passphrase: " PASSPHRASE
  echo
  [[ -n "$PASSPHRASE" ]] || fail "empty passphrase refused"
  if [[ -z "$VERIFY" ]]; then
    read -rsp "Confirm passphrase: " again
    echo
    [[ "$PASSPHRASE" == "$again" ]] || fail "passphrases do not match"
  fi
}

# ---------------------------------------------------------------------- verify
if [[ -n "$VERIFY" ]]; then
  [[ -f "$VERIFY" ]] || fail "no such archive: $VERIFY"
  log "verifying $VERIFY"
  read_passphrase
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT

  if ! printf '%s' "$PASSPHRASE" \
      | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$VERIFY" \
          -pass stdin -out "$tmp/payload.tar" 2>/dev/null; then
    fail "decryption failed: wrong passphrase, or the archive is corrupt"
  fi

  printf '    sha256  %s\n' "$(sha256sum "$VERIFY" | cut -d' ' -f1)"
  tar -tf "$tmp/payload.tar" > "$tmp/raw" || fail "payload is not a readable tar"
  # tar lists directories with a trailing slash; count real files only.
  grep -v '/$' "$tmp/raw" > "$tmp/list" || true
  printf '    files   %s\n' "$(wc -l < "$tmp/list" | tr -d ' ')"

  missing=0
  # The four consensus keys are the irreplaceable part; check every one.
  for i in 1 2 3 4; do
    if ! grep -q "ceremony/priv_validator_key\.v$i\.json$" "$tmp/list"; then
      echo "    MISSING ceremony/priv_validator_key.v$i.json" >&2
      missing=$((missing + 1))
    fi
  done
  for f in genesis.json comet-genesis.json comet-validator-map.json; do
    grep -q "mainnet/$f$" "$tmp/list" || { echo "    MISSING $f" >&2; missing=$((missing + 1)); }
  done

  if (( missing )); then
    fail "$missing required file(s) absent from the archive"
  fi
  log "archive decrypts and contains all four consensus keys plus the genesis set"
  log "a backup is only a backup once it is stored off this host"
  exit 0
fi

# ---------------------------------------------------------------------- create
[[ -n "$OUT" ]] || fail "--out is required (or use --verify <archive>)"
[[ -d "$BASE_DIR" ]] || fail "no such base dir: $BASE_DIR"
[[ -f "$OUT" ]] && fail "$OUT already exists; refusing to overwrite a backup"

CEREMONY="$BASE_DIR/ceremony"
[[ -d "$CEREMONY" ]] || fail "missing $CEREMONY"

# Every instance must actually have its consensus key recorded in ceremony/,
# otherwise this would silently produce a backup that cannot rebuild the set.
for i in 1 2 3 4; do
  [[ -f "$CEREMONY/priv_validator_key.v$i.json" ]] \
    || fail "missing $CEREMONY/priv_validator_key.v$i.json; refusing to back up an incomplete set"
done

log "collecting identity material from $BASE_DIR"
out_dir="$(dirname "$OUT")"
mkdir -p "$out_dir"

# Relative paths under the network directory, so the archive restores with
# `tar -xf ... -C /srv/lidex`. Chain data and volatile state are excluded:
# priv_validator_state.json is live signing state, not identity, and restoring a
# stale copy of it can make a validator refuse to sign.
paths=()
[[ -d "$CEREMONY" ]] && paths+=("$NETWORK/ceremony")
for f in genesis.json comet-genesis.json comet-validator-map.json validator-map.json node-spec.json; do
  [[ -f "$BASE_DIR/$f" ]] && paths+=("$NETWORK/$f")
done
if [[ -d "$BASE_DIR/instances" ]]; then
  while IFS= read -r -d '' f; do
    paths+=("$NETWORK/instances/${f#./}")
  done < <(cd "$BASE_DIR/instances" && find . \
             \( -name 'instance.env' \
                -o -path '*/config/node_key.json' \
                -o -path '*/config/priv_validator_key.json' \
                -o -path '*/config/genesis.json' \
                -o -path '*/config/config.toml' \) -print0)
fi
(( ${#paths[@]} )) || fail "nothing to back up under $BASE_DIR"

read_passphrase

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Owned by root and 0600 in the payload where it matters; the archive itself is
# written 0600 regardless.
( cd "$(dirname "$BASE_DIR")" && tar -cf "$tmp/payload.tar" "${paths[@]}" )

log "encrypting"
tmpout="$OUT.tmp-$$"
printf '%s' "$PASSPHRASE" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -in "$tmp/payload.tar" -out "$tmpout" -pass stdin
chmod 0600 "$tmpout"
mv "$tmpout" "$OUT"

# Verify immediately, with the same passphrase, so an unreadable backup never
# gets reported as a success.
if ! printf '%s' "$PASSPHRASE" \
    | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$OUT" \
        -pass stdin 2>/dev/null | tar -tf - >/dev/null 2>&1; then
  rm -f "$OUT"
  fail "self-check failed: the archive does not decrypt; removed $OUT"
fi

log "wrote $OUT"
printf '    size    %s\n' "$(du -h "$OUT" | cut -f1)"
printf '    sha256  %s\n' "$(sha256sum "$OUT" | cut -d' ' -f1)"

# List what is ACTUALLY in the archive, not the arguments handed to tar: the
# ceremony directory is passed as a directory, so the four consensus keys only
# appear in a recursive listing. This is the record the operator keeps.
tar -tf "$tmp/payload.tar" | grep -v '/$' > "$tmp/actual" || true
printf '    files   %s\n' "$(wc -l < "$tmp/actual" | tr -d ' ')"
printf '    contents\n'
while IFS= read -r f; do printf '      %s\n' "$f"; done < "$tmp/actual"

printf '\n    consensus keys present\n'
for i in 1 2 3 4; do
  if grep -q "ceremony/priv_validator_key\.v$i\.json$" "$tmp/actual"; then
    printf '      v%s  present\n' "$i"
  else
    printf '      v%s  MISSING\n' "$i"
  fi
done

cat <<'EOF'

NEXT, AND THIS IS THE PART THAT MATTERS:

  Move the archive to storage that is not this host -- another machine, or
  object storage. It holds the private keys for every validator in chain 72122;
  leaving it on the same disk as the keys does not survive a disk failure.

  Record the sha256 above somewhere separate from the archive itself, so a
  corrupt copy can be detected before you rely on it.

  Test the passphrase now, while the original keys are still here:
    ./deploy/scripts/mainnet-backup-keys.sh --verify <archive>

EOF
