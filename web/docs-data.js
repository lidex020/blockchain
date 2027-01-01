/* LIDEX Documentation — single source for the Documents section.
   Each document: id, title, category, updated, version, status, summary, body.
   status: "published" (factual content) or "pending" (official text to be provided).
   Update a document here and the page + PDF list stay in sync. */

window.LIDEX_DOCS = [
  /* ---------------- A. GETTING STARTED ---------------- */
  {
    id: 'what-is-lidex',
    title: 'What is LIDEX',
    category: 'Getting Started',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'LIDEX is an independent, EVM-compatible Layer 1 blockchain with a live mainnet.',
    body: `
      <h3>Overview</h3>
      <p>LIDEX is an independent, EVM-compatible Layer 1 blockchain. It runs a validator-signed consensus layer that produces blocks, with a standard EVM execution environment on top where smart contracts run.</p>
      <h3>The native coin</h3>
      <p>Lidex Coin (LDX) is the native coin of the network. It is <strong>not a token</strong> and <strong>not an ERC-20</strong>. Gas for transactions and smart contracts is paid in the native coin LDX, and LDX is the coin used for staking with validators.</p>
      <h3>What is live</h3>
      <p>The LIDEX mainnet, the native coin, validators, delegators, EVM smart contracts, the block explorer, and the JSON-RPC and WebSocket endpoints are all live on Mainnet.</p>`
  },
  {
    id: 'mainnet-overview',
    title: 'LIDEX Mainnet Overview',
    category: 'Getting Started',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The live mainnet network: chain ID, endpoints, and what it runs.',
    body: `
      <h3>Network</h3>
      <p>LIDEX Mainnet is the live mainnet network of the LIDEX blockchain.</p>
      <table class="kv-table"><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody>
      <tr><td>Network</td><td class="val">LIDEX Mainnet</td></tr>
      <tr><td>Type</td><td class="val">Independent EVM-Compatible Layer 1</td></tr>
      <tr><td>Chain ID</td><td class="val">72122 (hex 0x119BA)</td></tr>
      <tr><td>Native Coin</td><td class="val">Lidex Coin (LDX)</td></tr>
      <tr><td>Decimals</td><td class="val">18</td></tr>
      <tr><td>Max Supply</td><td class="val">100,000,000 LDX</td></tr>
      <tr><td>RPC</td><td class="val">https://rpc.lidex.tech</td></tr>
      <tr><td>WebSocket</td><td class="val">wss://ws.lidex.tech</td></tr>
      <tr><td>Explorer</td><td class="val">https://explorer.lidex.tech</td></tr>
      </tbody></table>`
  },
  {
    id: 'connect-to-mainnet',
    title: 'How to Connect to LIDEX Mainnet',
    category: 'Getting Started',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Add the LIDEX Mainnet configuration to a standard EVM wallet.',
    body: `
      <h3>Add the network</h3>
      <p>Use a standard EVM wallet and add the LIDEX Mainnet configuration below. A wallet that already knows the chain can switch directly with chain ID 72122.</p>
      <div class="code-block"><button class="copy-btn" data-copy="conn-config">Copy</button><pre id="conn-config">{
  "chainId": "72122",
  "chainName": "LIDEX Mainnet",
  "nativeCurrency": {
    "name": "Lidex Coin",
    "symbol": "LDX",
    "decimals": 18
  },
  "rpcUrls": ["https://rpc.lidex.tech"],
  "blockExplorerUrls": ["https://explorer.lidex.tech"]
}</pre></div>
      <h3>Verify the connection</h3>
      <p>After switching, the wallet should report chain ID <strong>72122</strong>. You can confirm with the <code>eth_chainId</code> JSON-RPC method.</p>`
  },
  {
    id: 'network-configuration',
    title: 'Network Configuration',
    category: 'Getting Started',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The canonical network configuration for LIDEX Mainnet.',
    body: `
      <table class="kv-table"><thead><tr><th>Property</th><th>Value</th><th>Notes</th></tr></thead><tbody>
      <tr><td>Network</td><td class="val">LIDEX Mainnet</td><td>Live mainnet network</td></tr>
      <tr><td>Type</td><td class="val">Independent EVM-Compatible Layer 1</td><td>EVM execution on a validator-signed Layer 1</td></tr>
      <tr><td>Chain ID</td><td class="val">72122</td><td>Hex 0x119BA</td></tr>
      <tr><td>Native Coin</td><td class="val">Lidex Coin (LDX)</td><td>Native coin — not a token, not ERC-20</td></tr>
      <tr><td>Decimals</td><td class="val">18</td><td>Standard EVM precision</td></tr>
      <tr><td>Max Supply</td><td class="val">100,000,000 LDX</td><td>Fixed maximum supply</td></tr>
      <tr><td>RPC</td><td class="val">https://rpc.lidex.tech</td><td>JSON-RPC endpoint</td></tr>
      <tr><td>WebSocket</td><td class="val">wss://ws.lidex.tech</td><td>WebSocket endpoint</td></tr>
      <tr><td>Explorer</td><td class="val">https://explorer.lidex.tech</td><td>Block explorer</td></tr>
      </tbody></table>`
  },

  /* ---------------- B. NETWORK DOCUMENTS ---------------- */
  {
    id: 'network-specifications',
    title: 'Network Specifications',
    category: 'Network',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Chain ID, endpoints, and the technical specification of LIDEX Mainnet.',
    body: `
      <h3>Specification</h3>
      <table class="kv-table"><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody>
      <tr><td>Chain ID</td><td class="val">72122</td></tr>
      <tr><td>Hex Chain ID</td><td class="val">0x119BA</td></tr>
      <tr><td>CAIP-2</td><td class="val">eip155:72122</td></tr>
      <tr><td>Network type</td><td class="val">Independent EVM-Compatible Layer 1</td></tr>
      <tr><td>Consensus</td><td class="val">Validator-signed Layer 1 consensus</td></tr>
      <tr><td>Execution</td><td class="val">EVM</td></tr>
      <tr><td>Native currency</td><td class="val">Lidex Coin (LDX), 18 decimals</td></tr>
      <tr><td>RPC</td><td class="val">https://rpc.lidex.tech</td></tr>
      <tr><td>WebSocket</td><td class="val">wss://ws.lidex.tech</td></tr>
      <tr><td>Explorer</td><td class="val">https://explorer.lidex.tech</td></tr>
      </tbody></table>`
  },
  {
    id: 'rpc-reference',
    title: 'RPC Reference',
    category: 'Network',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The JSON-RPC endpoint and the standard methods used to query LIDEX Mainnet.',
    body: `
      <h3>Endpoint</h3>
      <div class="code-block"><button class="copy-btn" data-copy="rpc-url">Copy</button><pre id="rpc-url">https://rpc.lidex.tech</pre></div>
      <h3>Request format</h3>
      <p>LIDEX Mainnet accepts standard JSON-RPC 2.0 requests over HTTPS.</p>
      <div class="code-block"><button class="copy-btn" data-copy="rpc-req">Copy</button><pre id="rpc-req">{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "eth_blockNumber",
  "params": []
}</pre></div>
      <h3>Common methods</h3>
      <table class="kv-table"><thead><tr><th>Method</th><th>Description</th></tr></thead><tbody>
      <tr><td class="val">eth_blockNumber</td><td>Latest block number</td></tr>
      <tr><td class="val">eth_getBlockByNumber</td><td>Block details by number</td></tr>
      <tr><td class="val">eth_chainId</td><td>Chain ID (returns 0x119BA)</td></tr>
      <tr><td class="val">eth_getBalance</td><td>Balance of an address</td></tr>
      <tr><td class="val">eth_sendRawTransaction</td><td>Submit a signed transaction</td></tr>
      <tr><td class="val">eth_call</td><td>Execute a call without submitting</td></tr>
      </tbody></table>`
  },
  {
    id: 'websocket-reference',
    title: 'WebSocket Reference',
    category: 'Network',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The WebSocket endpoint for subscriptions and live updates.',
    body: `
      <h3>Endpoint</h3>
      <div class="code-block"><button class="copy-btn" data-copy="ws-url">Copy</button><pre id="ws-url">wss://ws.lidex.tech</pre></div>
      <h3>Subscribe to new blocks</h3>
      <p>Use standard JSON-RPC subscriptions over the WebSocket connection.</p>
      <div class="code-block"><button class="copy-btn" data-copy="ws-sub">Copy</button><pre id="ws-sub">{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "eth_subscribe",
  "params": ["newHeads"]
}</pre></div>
      <p>Subscription notifications are delivered over the same WebSocket connection.</p>`
  },
  {
    id: 'network-status-guide',
    title: 'Network Status & Connection Guide',
    category: 'Network',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'How to check the live status of the network and diagnose connection issues.',
    body: `
      <h3>Check the status</h3>
      <p>The network status page reports live figures fetched at runtime from the LIDEX mainnet RPC: the latest block, total transactions, the validator set, and the chain ID.</p>
      <h3>Verify the chain</h3>
      <p>Confirm the chain ID is 72122 with <code>eth_chainId</code>. If the RPC or explorer is unreachable, the status page reports <strong>“Live data temporarily unavailable”</strong> with a link to the explorer. LIDEX never displays simulated data.</p>
      <h3>Common checks</h3>
      <ul>
      <li>Confirm the RPC URL is <code>https://rpc.lidex.tech</code>.</li>
      <li>Confirm the chain ID is <code>72122</code> (hex <code>0x119BA</code>).</li>
      <li>Check the explorer at <code>https://explorer.lidex.tech</code> for block and transaction visibility.</li>
      </ul>`
  },
  {
    id: 'explorer-guide',
    title: 'Explorer Guide',
    category: 'Network',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Using the LIDEX block explorer to inspect the live chain.',
    body: `
      <h3>Explorer</h3>
      <p>The LIDEX block explorer is live at <code>https://explorer.lidex.tech</code>. It provides block, transaction, and address views for the live mainnet.</p>
      <h3>What you can view</h3>
      <ul>
      <li>Blocks — height, timestamp, and transaction list.</li>
      <li>Transactions — sender, recipient, value, and status.</li>
      <li>Addresses — balance, transaction history, and asset information.</li>
      </ul>`
  },

  /* ---------------- C. DEVELOPERS DOCUMENTS ---------------- */
  {
    id: 'evm-compatibility',
    title: 'EVM Compatibility',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'LIDEX runs a standard EVM execution environment for Solidity smart contracts.',
    body: `
      <h3>Execution environment</h3>
      <p>LIDEX runs a standard EVM execution environment. Solidity contracts and standard Ethereum-style tooling work against the live mainnet.</p>
      <h3>Native gas</h3>
      <p>Execution is paid in the native coin LDX. LDX is the native coin of the network — not a token and not an ERC-20.</p>
      <h3>Accounts and contracts</h3>
      <p>Accounts, transactions, signatures, and the state model follow standard EVM semantics. Solidity contracts compile and deploy on LIDEX.`
  },
  {
    id: 'solidity-development',
    title: 'Solidity Smart Contract Development',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Writing and compiling Solidity contracts for LIDEX Mainnet.',
    body: `
      <h3>Writing contracts</h3>
      <p>Write Solidity contracts using standard Solidity. LIDEX runs a standard EVM execution environment, so contracts follow the same semantics as on any EVM chain.</p>
      <h3>Gas</h3>
      <p>Gas for deployment and execution is paid in the native coin LDX.</p>
      <h3>Testing</h3>
      <p>Test contracts against the live mainnet endpoints before deployment, and confirm the chain ID is 72122.`
  },
  {
    id: 'contract-deployment',
    title: 'Contract Deployment Guide',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Deploying a Solidity contract to LIDEX Mainnet.',
    body: `
      <h3>Preparation</h3>
      <p>Confirm the wallet or tool is connected to LIDEX Mainnet (chain ID 72122) and holds native LDX for gas.</p>
      <h3>Deployment</h3>
      <p>Deploy through any standard EVM deployment flow, pointing at the RPC endpoint <code>https://rpc.lidex.tech</code>. Once deployed, the contract address is visible on the explorer at <code>https://explorer.lidex.tech</code>.`
  },
  {
    id: 'contract-verification',
    title: 'Contract Verification',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Verifying deployed contracts on LIDEX Mainnet — only if supported.',
    body: `
      <h3>Verification</h3>
      <p>Contract verification on LIDEX Mainnet is available only if the explorer supports it. Check the explorer at <code>https://explorer.lidex.tech</code> for the verification flow for a deployed contract.</p>
      <p>If verification is not supported by the explorer, the deployed bytecode can still be inspected directly on-chain.`
  },
  {
    id: 'wallet-integration',
    title: 'Wallet Integration / Adding LIDEX Mainnet',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Adding LIDEX Mainnet to standard EVM wallets.',
    body: `
      <h3>Configuration</h3>
      <p>Use the network configuration below to add LIDEX Mainnet to a standard EVM wallet.</p>
      <div class="code-block"><button class="copy-btn" data-copy="wallet-config">Copy</button><pre id="wallet-config">{
  "chainId": "72122",
  "chainName": "LIDEX Mainnet",
  "nativeCurrency": {
    "name": "Lidex Coin",
    "symbol": "LDX",
    "decimals": 18
  },
  "rpcUrls": ["https://rpc.lidex.tech"],
  "blockExplorerUrls": ["https://explorer.lidex.tech"]
}</pre></div>
      <h3>Switching</h3>
      <p>A wallet that already knows the chain can switch directly with chain ID 72122 (hex 0x119BA).`
  },
  {
    id: 'code-examples',
    title: 'Code Examples',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Tested JSON-RPC examples for LIDEX Mainnet.',
    body: `
      <h3>Latest block number</h3>
      <div class="code-block"><button class="copy-btn" data-copy="ex-block">Copy</button><pre id="ex-block">curl https://rpc.lidex.tech \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,
    "method":"eth_blockNumber",
    "params":[]}'</pre></div>
      <h3>Chain ID</h3>
      <div class="code-block"><button class="copy-btn" data-copy="ex-chain">Copy</button><pre id="ex-chain">curl https://rpc.lidex.tech \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,
    "method":"eth_chainId",
    "params":[]}'
# Result: 0x119BA  (72122)</pre></div>
      <p>These examples are tested on LIDEX Mainnet.`
  },
  {
    id: 'api-documentation',
    title: 'API Documentation',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The JSON-RPC and WebSocket API surface for LIDEX Mainnet.',
    body: `
      <h3>JSON-RPC API</h3>
      <p>The JSON-RPC endpoint is <code>https://rpc.lidex.tech</code> and accepts standard JSON-RPC 2.0 requests. See the RPC Reference for the method list.</p>
      <h3>WebSocket API</h3>
      <p>The WebSocket endpoint is <code>wss://ws.lidex.tech</code> and supports standard subscriptions. See the WebSocket Reference.</p>`
  },
  {
    id: 'troubleshooting-faq',
    title: 'Troubleshooting + FAQ',
    category: 'Developers',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Common connection and development issues on LIDEX Mainnet.',
    body: `
      <h3>The wallet does not know the chain</h3>
      <p>Add the LIDEX Mainnet configuration (chain ID 72122) using the wallet's add-network flow, then switch.</p>
      <h3>RPC requests fail</h3>
      <p>Confirm the RPC URL is <code>https://rpc.lidex.tech</code> and that the request is a valid JSON-RPC 2.0 payload. If the endpoint is unreachable, check the explorer at <code>https://explorer.lidex.tech</code>.</p>
      <h3>Transactions do not appear</h3>
      <p>Confirm the wallet is on chain ID 72122 and holds native LDX for gas. Inspect pending and confirmed transactions on the explorer.`
  },

  /* ---------------- D. LDX DOCUMENTS ---------------- */
  {
    id: 'ldx-overview',
    title: 'Lidex Coin (LDX) Overview',
    category: 'LDX',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'LDX is the native coin of LIDEX — not a token, not an ERC-20.',
    body: `
      <h3>Native coin</h3>
      <p>Lidex Coin (LDX) is the native coin of the LIDEX network. It is <strong>not a token</strong> and <strong>not an ERC-20</strong>.</p>
      <h3>Uses</h3>
      <p>LDX is used for gas on transactions and smart contracts, and is the coin used for staking with validators.</p>
      <h3>Precision</h3>
      <p>LDX has 18 decimals, the standard EVM precision.`
  },
  {
    id: 'max-supply-allocation',
    title: 'Max Supply & Allocation',
    category: 'LDX',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The 100,000,000 LDX maximum supply and its allocation.',
    body: `
      <h3>Maximum supply</h3>
      <p>The maximum supply of LIDEX is fixed at <strong>100,000,000 LDX</strong>.</p>
      <h3>Allocation</h3>
      <table class="kv-table"><thead><tr><th>Allocation</th><th>Amount (LDX)</th><th>Share</th></tr></thead><tbody>
      <tr><td>Community Participation</td><td class="val">35,000,000</td><td>35%</td></tr>
      <tr><td>Validator Security</td><td class="val">25,000,000</td><td>25%</td></tr>
      <tr><td>Developers &amp; Ecosystem</td><td class="val">15,000,000</td><td>15%</td></tr>
      <tr><td>Foundation &amp; Network</td><td class="val">10,000,000</td><td>10%</td></tr>
      <tr><td>Partnerships &amp; Ecosystem</td><td class="val">15,000,000</td><td>15%</td></tr>
      <tr><td><strong>Total</strong></td><td class="val"><strong>100,000,000</strong></td><td>100%</td></tr>
      </tbody></table>
      <div class="notice">Allocation is <strong>NOT</strong> circulating supply.</div>`
  },
  {
    id: 'supply-definitions',
    title: 'Supply Definitions',
    category: 'LDX',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Max, issued, circulating, allocated, and locked — what each supply term means.',
    body: `
      <h3>Definitions</h3>
      <table class="kv-table"><thead><tr><th>Term</th><th>Meaning</th></tr></thead><tbody>
      <tr><td class="val">Max Supply</td><td>The fixed maximum number of LDX that can ever exist: 100,000,000 LDX.</td></tr>
      <tr><td class="val">Issued</td><td>The LDX that has been created on-chain up to the current point in the chain's history.</td></tr>
      <tr><td class="val">Circulating</td><td>The LDX that is actually in circulation and available to be transferred or spent.</td></tr>
      <tr><td class="val">Allocated</td><td>The LDX assigned to an allocation (community, validator, developers, foundation, partnerships).</td></tr>
      <tr><td class="val">Locked</td><td>Allocated LDX held under a vesting schedule and not yet released to its recipient.</td></tr>
      </tbody></table>`
  },

  /* ---------------- E. VALIDATOR & DELEGATOR ---------------- */
  {
    id: 'validator-overview',
    title: 'Validator Overview & Responsibilities',
    category: 'Validator & Delegator',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'What validators do on LIDEX and the responsibilities of the role.',
    body: `
      <h3>Role</h3>
      <p>Validators are the set that signs and produces blocks on the LIDEX network. The network is secured by staked LDX.</p>
      <h3>Responsibilities</h3>
      <ul>
      <li>Propose, sign, and finalize blocks.</li>
      <li>Maintain a running, connected node.</li>
      <li>Operate with the staked LDX that backs the role.</li>
      </ul>
      <p>This document does not state rewards, yields, or commissions.`
  },
  {
    id: 'delegator-participation',
    title: 'Delegator Participation',
    category: 'Validator & Delegator',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'How delegators participate in and support the network.',
    body: `
      <h3>Participation</h3>
      <p>Delegators participate in the network by delegating LDX to a validator. Delegation supports the validator set that signs and produces blocks.</p>
      <p>This document does not state rewards, yields, or commissions.`
  },
  {
    id: 'delegation-process',
    title: 'Delegation Process',
    category: 'Validator & Delegator',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The steps to delegate LDX to a validator.',
    body: `
      <h3>Steps</h3>
      <ol>
      <li>Choose a validator from the active set.</li>
      <li>Send a delegation of LDX to the validator, following the wallet or CLI flow.</li>
      <li>Confirm the delegation is recorded on-chain via the explorer.</li>
      </ol>
      <p>The exact command and parameters are provided by the wallet or CLI used.`
  },
  {
    id: 'participation-requirements',
    title: 'Participation Requirements',
    category: 'Validator & Delegator',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'What is needed to delegate or to operate a validator.',
    body: `
      <h3>Delegating</h3>
      <p>A delegator needs a wallet connected to LIDEX Mainnet (chain ID 72122) and LDX to delegate.</p>
      <h3>Validating</h3>
      <p>Operating a validator requires running a node, meeting the network's staking and operational requirements, and maintaining connectivity. Refer to the operational documentation for the current requirements.`
  },
  {
    id: 'risks-operational',
    title: 'Risks & Operational Considerations',
    category: 'Validator & Delegator',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'Operational and risk considerations for validators and delegators.',
    body: `
      <h3>Operational considerations</h3>
      <ul>
      <li>Node uptime and connectivity affect block production.</li>
      <li>Slashing or penalty mechanisms may apply for operational failures, as defined by the network.</li>
      <li>Delegation involves the risks of the validator's operation.</li>
      </ul>
      <p>Participants should review the network's rules and the risk disclosure before participating.`
  },

  /* ---------------- F. ECOSYSTEM DOCUMENTS ---------------- */
  {
    id: 'ecosystem-overview',
    title: 'Ecosystem Overview — What Is Live Today Only',
    category: 'Ecosystem',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The live ecosystem: mainnet, LDX, validators, delegators, smart contracts, explorer/RPC.',
    body: `
      <h3>What is live</h3>
      <p>The LIDEX ecosystem page lists only what is live on Mainnet today:</p>
      <ul>
      <li>LIDEX Mainnet — live, chain ID 72122</li>
      <li>Lidex Coin (LDX) — live, max supply 100,000,000 LDX</li>
      <li>Validators — live, securing the network</li>
      <li>Delegators — live, participating and supporting the network</li>
      <li>Smart Contracts — EVM compatible, Solidity, deploy on LIDEX</li>
      <li>Explorer + RPC + WebSocket — live</li>
      <li>Wallets — connect to LIDEX Mainnet</li>
      <li>Developers — build on LIDEX</li>
      </ul>
      <p>No future products are listed.`
  },
  {
    id: 'ecosystem-participate',
    title: 'How to Participate / Connect / Build',
    category: 'Ecosystem',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'How to take part in each live part of the ecosystem.',
    body: `
      <h3>Connect</h3>
      <p>Connect a standard EVM wallet to LIDEX Mainnet using the network configuration (chain ID 72122).</p>
      <h3>Participate</h3>
      <p>Delegators participate by delegating LDX to a validator.</p>
      <h3>Build</h3>
      <p>Developers build on LIDEX using the EVM environment, the RPC, and the WebSocket endpoint.`
  },

  /* ---------------- G. SECURITY & TRANSPARENCY ---------------- */
  {
    id: 'security-overview',
    title: 'Security Overview',
    category: 'Security & Transparency',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'How the network is secured, with no absolute guarantees and no audit claim.',
    body: `
      <h3>Securing the network</h3>
      <p>The LIDEX network is secured by a validator set that signs and produces blocks, backed by staked LDX.</p>
      <h3>Scope of this document</h3>
      <p>This overview makes no absolute guarantees about security. No audit claim is made unless a verified audit report is provided and linked below.`
  },
  {
    id: 'audit-reports',
    title: 'Audit Reports',
    category: 'Security & Transparency',
    updated: '2026-11-16',
    version: '—',
    status: 'pending',
    summary: 'Verified audit reports, with scope and date — only if provided.',
    body: `
      <div class="doc-pending">[Official document to be provided by LIDEX — Coming Soon]</div>
      <p>Audit reports are published here only if provided and verified, with the audit scope and the report date. No audit claim is made without a verified report.`
  },
  {
    id: 'vulnerability-reporting',
    title: 'Vulnerability Reporting / Responsible Disclosure',
    category: 'Security & Transparency',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'How to report a vulnerability responsibly.',
    body: `
      <h3>Responsible disclosure</h3>
      <p>If you believe you have found a security vulnerability in the LIDEX network or its software, report it responsibly. Do not disclose the vulnerability publicly before it has been reviewed and addressed.</p>
      <p>Report the issue to the LIDEX team through the official channels and allow reasonable time for review and remediation before any public disclosure.`
  },
  {
    id: 'risk-disclosure',
    title: 'Risk Disclosure',
    category: 'Security & Transparency',
    updated: '2026-11-16',
    version: '1.0',
    status: 'published',
    summary: 'The risks associated with participating in the network.',
    body: `
      <h3>Risk disclosure</h3>
      <p>Participating in a blockchain network, including delegating, validating, holding, and transacting, involves risk. These activities can result in the loss of staked or delegated funds, and the software and network are subject to operational, technical, and security risks.</p>
      <p>This document does not guarantee any outcome. Participants should conduct their own assessment and understand the network's rules before participating.`
  },

  /* ---------------- H. LEGAL & POLICY ---------------- */
  {
    id: 'terms-of-use',
    title: 'Terms of Use',
    category: 'Legal & Policy',
    updated: '—',
    version: '—',
    status: 'pending',
    summary: 'The terms that govern use of the LIDEX website and services.',
    body: `
      <div class="doc-pending">[Official document to be provided by LIDEX — Coming Soon]</div>`
  },
  {
    id: 'privacy-policy',
    title: 'Privacy Policy',
    category: 'Legal & Policy',
    updated: '—',
    version: '—',
    status: 'pending',
    summary: 'How the LIDEX website handles personal data.',
    body: `
      <div class="doc-pending">[Official document to be provided by LIDEX — Coming Soon]</div>`
  },
  {
    id: 'cookie-policy',
    title: 'Cookie Policy',
    category: 'Legal & Policy',
    updated: '—',
    version: '—',
    status: 'pending',
    summary: 'The use of cookies on the LIDEX website, if applicable.',
    body: `
      <div class="doc-pending">[Official document to be provided by LIDEX — Coming Soon]</div>`
  },
];
