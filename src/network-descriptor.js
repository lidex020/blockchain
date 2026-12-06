'use strict';
/**
 * The one definition of "what this chain is".
 *
 * Three things read a network descriptor and they must never disagree:
 *   - the explorer, which needs rpcUrl and the system contract addresses,
 *   - a wallet, through EIP-3085 `wallet_addEthereumChain` (chainId as hex,
 *     chainName, nativeCurrency, rpcUrls, blockExplorerUrls) and EIP-3326
 *     `wallet_switchEthereumChain` (chainId only),
 *   - directory listings such as Chainlist, which key on `eip155:<id>`.
 *
 * The node serves this at /network.json, the static host ships a copy written by
 * scripts/export-network-json.js, and the Chainlist entry is generated from the
 * same structure. Keeping the shape in one function is what stops a wallet from
 * being told something the chain does not do.
 *
 * Every value is supplied by the caller from the running chain; nothing here is
 * a chain-specific constant apart from the field names the specs require.
 */

const HEX_QUANTITY = /^0x[0-9a-f]+$/;

/**
 * @param {object} input
 * @param {bigint|number|string} input.chainId  EIP-155 chain id (decimal)
 * @param {string} input.chainName
 * @param {string} input.rpcUrl
 * @param {string} input.wsUrl
 * @param {string} input.explorerUrl
 * @param {{name: string, symbol: string, decimals: number}} input.currency
 * @param {object} [input.contracts]
 * @param {object} [input.faucet]
 * @param {string|number|bigint} [input.minGasPrice]
 * @param {number} [input.slip44]
 * @param {string} [input.shortName]  EIP-3770 short name
 * @param {string[]} [input.extraRpcUrls]  additional endpoints, e.g. a fallback
 * @param {string} [input.infoURL]
 * @param {string[]} [input.features]  EIP numbers this chain implements
 */
function buildNetworkDescriptor(input) {
  const chainId = BigInt(input.chainId);
  if (chainId <= 0n) throw new Error(`chain id must be positive (got ${input.chainId})`);
  const hexChainId = `0x${chainId.toString(16)}`;
  if (!HEX_QUANTITY.test(hexChainId)) throw new Error(`chain id ${input.chainId} does not encode as a hex quantity`);

  const currency = input.currency;
  if (!currency || !currency.symbol) throw new Error('the native currency needs a symbol');
  const decimals = Number(currency.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error(`native currency decimals must be an integer (got ${currency.decimals})`);
  }
  const nativeCurrency = { name: currency.name || currency.symbol, symbol: currency.symbol, decimals };

  const rpcUrls = [input.rpcUrl, ...(input.extraRpcUrls ?? [])].filter(Boolean);
  if (!rpcUrls.length) throw new Error('at least one RPC URL is required');
  const explorerUrl = input.explorerUrl;
  if (!explorerUrl) throw new Error('an explorer URL is required');

  const features = (input.features ?? ['EIP155', 'EIP1559']).map((name) => ({ name }));

  return {
    chainName: input.chainName,
    chain: currency.symbol,
    chainId: chainId.toString(),
    // A wallet compares quantities; a directory keys on the CAIP-2 pair. Both are
    // derived so a chain id is never written twice in two formats.
    hexChainId,
    caip2: `eip155:${chainId}`,
    networkId: Number(chainId),
    slip44: Number(input.slip44 ?? 721),
    shortName: input.shortName || 'lidex',
    // `currency` is kept for the explorer; `nativeCurrency` and `rpcUrls` are the
    // field names a wallet reads. They carry the same values on purpose.
    rpcUrl: rpcUrls[0],
    rpcUrls,
    wsUrl: input.wsUrl,
    currency: nativeCurrency,
    nativeCurrency,
    explorers: [{ name: 'Lidex Explorer', url: explorerUrl, standard: 'EIP3091' }],
    explorerUrl,
    blockExplorerUrls: [explorerUrl],
    infoURL: input.infoURL || 'https://lidex.tech/',
    // Two different things, deliberately not one field. `iconUrl` is where a
    // wallet or a directory can fetch the artwork over HTTPS. `icon` is the
    // stem of the file in ethereum-lists/chains `_data/icons`, and the
    // registry rejects a URL in that slot. Conflating them produces a
    // submission that looks complete and is not.
    iconUrl: input.iconUrl ?? null,
    icon: input.icon ?? null,
    features,
    contracts: input.contracts ?? {},
    faucet: input.faucet ?? { enabled: false },
    minGasPrice: input.minGasPrice === undefined ? undefined : BigInt(input.minGasPrice).toString(),
  };
}

module.exports = { buildNetworkDescriptor };
