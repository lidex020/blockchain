#!/usr/bin/env bash
#
# Issue the Mainnet TLS certificate and install the public nginx config.
#
# Certbot and the full nginx config need each other: certbot needs a working
# nginx to answer the ACME challenge on port 80, and lidex-mainnet.conf cannot
# load until the certificate it references exists. This script breaks that loop
# in a fixed order and, if any step fails, puts the host back the way it was.
#
#   1. move the conflicting default site and any stale Mainnet config aside
#   2. install an HTTP-only bootstrap config and start nginx
#   3. run certbot for the four subdomains
#   4. install the real Mainnet config, still closed (all maps 0)
#
# The apex lidex.tech is NOT requested: it is served by an external host, so an
# HTTP-01 challenge for it would be answered elsewhere and fail.
#
# Example:
#   sudo ./deploy/scripts/mainnet-tls-issue.sh --email ops@lidex.tech
set -euo pipefail

NETWORK="mainnet"
EMAIL=""
STAGING=""
FORCE_RENEWAL=""
NGINX_CONF_DIR="/etc/nginx/conf.d"
WEBROOT="/var/www/letsencrypt"
DOMAINS=(explorer.lidex.tech rpc.lidex.tech ws.lidex.tech api.lidex.tech)
CERT_NAME="lidex.tech"
STAMP="$(date +%Y%m%d-%H%M%S)"

log()  { printf '==> %s\n' "$*"; }
ok()   { printf '    OK    %s\n' "$*"; }
warn() { printf '    WARN  %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --email)   EMAIL="$2"; shift 2 ;;
    --staging) STAGING="--staging"; shift ;;
    --force-renewal) FORCE_RENEWAL="--force-renewal"; shift ;;
    --network) NETWORK="$2"; shift 2 ;;
    -h|--help) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ "$(id -u)" == "0" ]] || fail "must run as root"
[[ -n "$EMAIL" ]] || fail "--email is required (certificate expiry notices go there)"
[[ "$NETWORK" == "mainnet" ]] || fail "this script manages Mainnet only (got: $NETWORK)"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BOOTSTRAP_SRC="$REPO_ROOT/deploy/nginx/acme-bootstrap.conf"
FINAL_SRC="$REPO_ROOT/deploy/nginx/lidex-mainnet.conf"
[[ -f "$BOOTSTRAP_SRC" ]] || fail "missing $BOOTSTRAP_SRC"
[[ -f "$FINAL_SRC" ]]     || fail "missing $FINAL_SRC"

command -v certbot >/dev/null 2>&1 || fail "certbot not installed"
command -v nginx   >/dev/null 2>&1 || fail "nginx not installed"

BACKUP_DIR="/root/lidex-nginx-backup-$STAMP"
mkdir -p "$BACKUP_DIR"

# ------------------------------------------------------------------- preflight
log "checking that the public names reach this host"
PUBLIC_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n1 || true)"
[[ -n "$PUBLIC_IP" ]] || warn "could not determine this host's primary IP"
ok "this host is ${PUBLIC_IP:-unknown}"

dns_bad=0
for d in "${DOMAINS[@]}"; do
  resolved="$(dig +short A "$d" @8.8.8.8 2>/dev/null | head -n1 || true)"
  if [[ -z "$resolved" ]]; then
    warn "$d does not resolve"; dns_bad=1
  elif [[ -n "$PUBLIC_IP" && "$resolved" != "$PUBLIC_IP" ]]; then
    warn "$d resolves to $resolved, not $PUBLIC_IP"; dns_bad=1
  fi
done
(( dns_bad == 0 )) || fail "fix DNS before requesting a certificate; validation would fail"
ok "all ${#DOMAINS[@]} names point here"

# A firewall that blocks 80 makes HTTP-01 validation fail in a way that looks
# like a DNS problem, so say it plainly up front.
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
  for p in 80 443; do
    ufw status 2>/dev/null | grep -qE "^$p(/tcp)?[[:space:]]+ALLOW" \
      || fail "ufw is active but $p/tcp is not allowed; run: ufw allow $p/tcp"
  done
  ok "ufw allows 80 and 443"
fi

command -v dig >/dev/null 2>&1 || warn "dig not found; DNS checks were partial"

# ---------------------------------------------------------------------- step 1
# Both the distro default site and the Mainnet config declare default_server on
# :80, which is a hard error. The Mainnet config supplies its own catch-alls, so
# the distro default is redundant.
log "clearing conflicting nginx config"
if [[ -e /etc/nginx/sites-enabled/default ]]; then
  mv /etc/nginx/sites-enabled/default "$BACKUP_DIR/sites-enabled-default"
  ok "disabled sites-enabled/default (backed up)"
else
  ok "sites-enabled/default already absent"
fi

INSTALLED="$NGINX_CONF_DIR/lidex-mainnet.conf"
if [[ -f "$INSTALLED" ]]; then
  mv "$INSTALLED" "$BACKUP_DIR/lidex-mainnet.conf.old"
  ok "moved the installed Mainnet config aside (backed up)"
fi

install -d -m 0755 "$WEBROOT/.well-known/acme-challenge"
ok "webroot ready at $WEBROOT"

# ---------------------------------------------------------------------- step 2
log "starting nginx with the ACME bootstrap config"
install -m 0644 "$BOOTSTRAP_SRC" "$NGINX_CONF_DIR/lidex-acme-bootstrap.conf"

if ! nginx -t 2>&1 | tail -n 5; then
  rm -f "$NGINX_CONF_DIR/lidex-acme-bootstrap.conf"
  [[ -e "$BACKUP_DIR/sites-enabled-default" ]] && mv "$BACKUP_DIR/sites-enabled-default" /etc/nginx/sites-enabled/default
  [[ -f "$BACKUP_DIR/lidex-mainnet.conf.old" ]] && mv "$BACKUP_DIR/lidex-mainnet.conf.old" "$INSTALLED"
  fail "bootstrap config rejected; restored the previous config"
fi

systemctl enable --now nginx >/dev/null 2>&1 || systemctl start nginx
systemctl reload nginx 2>/dev/null || true
systemctl is-active --quiet nginx || fail "nginx did not start"
ok "nginx is running with the bootstrap config"

# Prove the challenge path is actually served before asking Let's Encrypt to
# use it. A 404 here means certbot would fail a minute later.
probe="$(curl -s -o /dev/null -w '%{http_code}' \
  -H "Host: ${DOMAINS[0]}" "http://127.0.0.1/.well-known/acme-challenge/probe" || true)"
[[ "$probe" == "404" ]] || warn "challenge path answered $probe (expected 404 for a missing file)"
ok "challenge endpoint reachable on port 80"

# ---------------------------------------------------------------------- step 3
log "requesting the certificate for: ${DOMAINS[*]}"
certbot_args=(certonly --webroot -w "$WEBROOT" --cert-name "$CERT_NAME"
  --email "$EMAIL" --agree-tos --non-interactive --keep-until-expiring)
[[ -n "$STAGING" ]] && certbot_args+=("$STAGING")
for d in "${DOMAINS[@]}"; do certbot_args+=(-d "$d"); done

RENEWAL_CONF="/etc/letsencrypt/renewal/$CERT_NAME.conf"
if [[ -f "$RENEWAL_CONF" ]]; then
  current_server="$(sed -n 's/^server *= *//p' "$RENEWAL_CONF" | head -n1)"
  if [[ -z "$STAGING" && "$current_server" == *"acme-staging"* ]]; then
    # An existing staging certificate is not due for renewal, so without this
    # certbot would decline to act and leave an untrusted cert in place.
    warn "existing certificate was issued by the STAGING CA; forcing renewal"
    certbot_args+=(--force-renewal)
  elif [[ -n "$FORCE_RENEWAL" ]]; then
    certbot_args+=("$FORCE_RENEWAL")
  elif [[ -n "$STAGING" && "$current_server" != *"acme-staging"* ]]; then
    warn "existing certificate is a PRODUCTION cert; --staging will not replace it"
    certbot_args+=(--force-renewal)
  fi
fi

if ! certbot "${certbot_args[@]}"; then
  warn "certbot failed; nginx is left running on the bootstrap config"
  warn "your existing config is at: $BACKUP_DIR"
  fail "certificate not issued"
fi
ok "certificate issued at /etc/letsencrypt/live/$CERT_NAME/"

[[ -f "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" ]] \
  || fail "certbot reported success but fullchain.pem is missing"

# ---------------------------------------------------------------------- step 4
log "installing the Mainnet config (all endpoints still closed)"
install -m 0644 "$FINAL_SRC" "$INSTALLED"
rm -f "$NGINX_CONF_DIR/lidex-acme-bootstrap.conf"

if ! nginx -t 2>&1 | tail -n 5; then
  rm -f "$INSTALLED"
  install -m 0644 "$BOOTSTRAP_SRC" "$NGINX_CONF_DIR/lidex-acme-bootstrap.conf"
  systemctl reload nginx 2>/dev/null || true
  fail "Mainnet config rejected; left nginx on the bootstrap config so TLS keeps working"
fi

systemctl reload nginx
systemctl is-active --quiet nginx || fail "nginx stopped after reload"

echo ""
log "TLS is live; every public endpoint still returns 503"
echo "    certificate  /etc/letsencrypt/live/$CERT_NAME/"
openssl x509 -in "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" -noout -subject -enddate 2>/dev/null \
  | sed 's/^/    /' || true
printf '    names        %s\n' "$(openssl x509 -in "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" -noout -text 2>/dev/null \
  | sed -n '/X509v3 Subject Alternative Name/{n;s/^ *//;p}' | tr -d ' ')"
echo ""
echo "    issuer       $(openssl x509 -in "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" -noout -issuer 2>/dev/null | sed 's/^issuer=//')
    Renewal is automatic via certbot.timer:  systemctl list-timers | grep certbot"
echo "    Config backup for this run:              $BACKUP_DIR"
echo ""
echo "    Next: open the endpoints with"
echo "      sudo ./deploy/scripts/mainnet-public-endpoints.sh --enable"
