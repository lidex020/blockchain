# LIDEX public-domain deployment

## What this config does

`deploy/nginx/lidex-mainnet.conf` serves the live Mainnet public surface. The
chain itself runs on the same host behind a loopback-only gateway; nginx is the
only process with a public listener.

| Host | Serves | Backend |
|---|---|---|
| `lidex.tech`, `www.lidex.tech` | the site, on Vercel | Vercel deployment of `web/` |
| `rpc.lidex.tech` | Mainnet JSON-RPC, POST only | `127.0.0.1:8081` |
| `ws.lidex.tech/ws` | Mainnet WebSocket subscriptions | `127.0.0.1:8081/ws` |
| `api.lidex.tech` | `/health` and `/network.json` | `127.0.0.1:8081` |
| `explorer.lidex.tech` | the explorer bundle | `web/` from this repository |

Each public host is gated by an enable map at the top of the config
(`$lidex_mainnet_rpc_enabled`, `$lidex_mainnet_ws_enabled`,
`$lidex_mainnet_explorer_enabled`). A host whose map is `0` returns `503` rather
than reaching an upstream. This is the release switch: the map is the only
thing that changes when a host is published or withdrawn.

`lidex.tech` and `www.lidex.tech` are served by Vercel, not by this nginx
instance, so the apex address record stays with Vercel. The apex 308-redirects
to `www`, whose Vercel production branch is `arena/db9fd578-blockchain`.

### What the config deliberately does not do

- It does not expose P2P (`26600`–), the ABCI socket (`26800`–), the validator
  RPC (`26700`–), `/metrics`, or any signer endpoint. Only `80` and `443` are
  public.
- It does not terminate WebSocket upgrades anywhere except `/ws` on
  `ws.lidex.tech`.
- It does not allow the gateway's permissive CORS header through; nginx sets
  `Access-Control-Allow-Origin` from an allowlist that names the exact origins,
  including `https://www.lidex.tech`.
- It does not serve a Testnet portal or a generated docs site. Those hostnames
  are not part of the current deployment and are not advertised anywhere.

## DNS

Records for `lidex.tech`:

| Name | Type | Value |
|---|---|---|
| `@` | A | Vercel (apex stays on Vercel and redirects to `www`) |
| `www` | CNAME | Vercel project |
| `rpc` | A | public IPv4 of the chain host |
| `ws` | A | public IPv4 of the chain host |
| `api` | A | public IPv4 of the chain host |
| `explorer` | A | public IPv4 of the chain host |

`rpc`, `ws`, `api` and `explorer` all terminate on the same nginx instance and
are separated by `server_name`, not by separate hosts.

Use the DNS provider's proxy only if its WebSocket support, request-body limit,
timeout and origin-certificate behaviour have been tested against a JSON-RPC
POST. Otherwise use DNS-only records and terminate TLS on the host. Never
publish backend node, validator, ABCI or P2P addresses in DNS.

## Host and TLS setup

The reverse proxy, the four validators and the gateway run on one host. The
validators and the gateway bind to loopback; nginx is the only process with a
public listener. If the deployment is ever split across hosts, the gateway
moves with nginx rather than with a validator, and the validators keep their own
data directories and keys.

Install Nginx and Certbot from the distribution's supported packages. The
explorer bundle is served from `/srv/lidex/current/web` when that host is
enabled; do not make the repository or its data directories web-readable.

Create the ACME webroot and install the HTTP challenge server first:

```sh
sudo install -d -o root -g www-data -m 0755 /var/www/letsencrypt
sudo install -m 0644 deploy/nginx/acme-bootstrap.conf /etc/nginx/conf.d/lidex.conf
sudo nginx -t
sudo systemctl reload nginx
```

Issue one SAN certificate for the hosts nginx serves. `lidex.tech` and
`www.lidex.tech` are on Vercel and are covered by Vercel's own certificate.

```sh
sudo certbot certonly --webroot -w /var/www/letsencrypt \
  -d rpc.lidex.tech -d ws.lidex.tech -d api.lidex.tech -d explorer.lidex.tech
```

Then install the complete `deploy/nginx/lidex-mainnet.conf`, validate it, and
reload:

```sh
sudo install -m 0644 deploy/nginx/lidex-mainnet.conf /etc/nginx/conf.d/lidex.conf
sudo nginx -t
sudo systemctl reload nginx
sudo certbot renew --dry-run
```

The HSTS policy includes subdomains, so it applies to every host under
`lidex.tech`, including the ones on Vercel. Keep it only while every subdomain
serves HTTPS and certificate renewal has been tested on both sides; otherwise
drop `includeSubDomains` until it has.

## Firewall and private network policy

Public inbound policy:

- Allow TCP `80` only for ACME challenges and HTTP-to-HTTPS redirects.
- Allow TCP `443` for the named HTTPS services.
- Restrict SSH to an administrator VPN or fixed management addresses.
- Deny public access to application/backend ports, including the gateway
  (`8081`), the node RPC (`26700` and up), the ABCI socket (`26800` and up),
  P2P (`26600` and up), CometBFT `26656`/`26657`/`26658`/`26660`, and every
  validator signer or management port.
- Do not forward the CometBFT ABCI socket (`26658`) or CometBFT P2P/RPC,
  validator, Prometheus, or remote-signer ports through Nginx.

The four validators run on one host, each with its own data directory, key file
and port offset. They talk to each other over loopback P2P and to their own
CometBFT processes over loopback ABCI. The ABCI transport is unauthenticated, so
it must bind only to loopback and must only be reachable by the local CometBFT
process. Do not publish it, tunnel it to the public proxy, or allow arbitrary
local processes to reach it.

`lidex-gateway-mainnet.service` is the only process that faces nginx. It holds
no keys and speaks only JSON-RPC and the read-only HTTP endpoints; writes arrive
as `eth_sendRawTransaction` and are signed by the client. If the host is ever
split, each validator keeps its own data directory and key, and the gateway
moves with nginx rather than with a validator.

A separate Testnet deployment is not part of this configuration and must not
share a gateway, data directory, genesis or key store with Mainnet.

## Reverse-proxy behavior and network isolation

The gateway binds to loopback and nginx is the only public listener. The rules
that matter, and that the shipped config enforces:

1. One upstream (`127.0.0.1:8081`) serves Mainnet. There is no shared upstream
   between networks because only Mainnet is deployed.
2. Each hostname is enabled by its own map. Changing a map is the only way a
   host starts or stops answering; `nginx -t` then `systemctl reload nginx` is
   the whole release step for the edge.
3. RPC accepts `POST /` only, with a capped request body, per-client rate and
   connection limits, and an `Access-Control-Allow-Origin` taken from the
   allowlist rather than passed through from the gateway. The allowlist must
   name every origin the site is served from, including
   `https://www.lidex.tech`; the apex and `www` are different origins.
4. `Host`, `X-Forwarded-Proto` and `X-Forwarded-For` are set at the proxy. The
   node trusts proxy metadata only from loopback. `LIDEX_PUBLIC_RPC_URL`,
   `LIDEX_PUBLIC_WS_URL` and `LIDEX_EXPLORER_URL` are validated as HTTPS/WSS
   URLs and emitted by `/network.json`; a URL belonging to another network is
   rejected at startup.
5. WebSocket upgrades are accepted only on `/ws` with a checked `Origin`.
   Everything else is denied: `/p2p/*`, `/metrics`, validator ports, CometBFT
   transports and signer APIs never appear on a public vhost.
6. `/health` reports height and sync state and is served on `api.lidex.tech`,
   not on the RPC host. Pointing a monitor at the RPC host is a common mistake
   and will return a 404 from nginx.

Verify a change with `nginx -t`, an external TLS probe, a JSON-RPC POST that
returns `0x119ba` from `eth_chainId`, a WebSocket connect to `/ws`, a CORS
preflight from `https://www.lidex.tech`, and a direct request to the gateway
port from off-host that must fail.

## Deployment and release sequence

This is the sequence actually used for the current Mainnet deployment.

1. Provision the host, the four validators, and the loopback gateway. Confirm
   only `80` and `443` are reachable from off-host, and that the node, ABCI,
   P2P and validator ports are not.
2. Generate the Mainnet genesis and deploy the system contracts. The asset
   registry and the three factories are deployed from compiled artifacts and
   recorded in the genesis as `system_contracts`. This is a one-time step:
   regenerating genesis discards the chain.
3. Start the four validators and confirm a quorum: four validators bonded,
   block height advancing, `peers` reaching three on every node.
4. Emit `web/network.json` from the genesis with `scripts/export-network-json.js`
   so the site, wallets and the developer portal all read the same chain id,
   RPC URL and contract addresses.
5. Bring up the gateway and issue TLS for `rpc`, `ws`, `api` and `explorer`.
   Enable the RPC and WebSocket maps and verify `eth_chainId` returns
   `0x119ba` through nginx, not only from loopback.
6. Publish the site on Vercel with production branch
   `arena/db9fd578-blockchain`, and enable the explorer map once its bundle is
   installed on the host.
7. Run `bash deploy/scripts/mainnet-rpc-audit.sh` on the host. It exercises
   every method the explorer calls against the gateway and reports each one.
   Run it after any node, gateway or nginx change.

Keep the reverse-proxy configuration, DNS ownership, certificate renewal
records, firewall policy, service versions and release decisions under change
control. Never store private keys, credentials or certificate private keys in
the repository.

## Known gaps

- `explorer.lidex.tech` is not yet enabled; the map is `0` and the host serves
  the unavailable response. The bundle is served at the apex in the meantime.
- The faucet is disabled on Mainnet, and `web/network.json` publishes only
  `{"enabled": false}`. The site hides the faucet card when it sees that.
- There is no off-host backup of the validator key archive yet. See
  `docs/RECOVERY-NOTE.md` for what exists.
