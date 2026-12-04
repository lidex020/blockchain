(function () {
  'use strict';

  const links = window.LIDEX_COMMUNITY_LINKS;
  const sections = [
    ['home', 'Community'],
    ['programs', 'Apply'],
    ['announcements', 'Announcements'],
    ['discussions', 'Discussions'],
    ['governance', 'Governance'],
    ['ambassadors', 'Ambassadors'],
    ['developers', 'Developers'],
    ['validators', 'Validators'],
    ['partnerships', 'Partners'],
    ['events', 'Events'],
    ['grants', 'Grants'],
    ['contributors', 'Contributors'],
    ['help', 'Help center'],
  ];

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));

  function socialLink(key, label, className = 'btn ghost') {
    const url = links[key];
    if (!url) throw new Error(`Missing Lidex community link: ${key}`);
    return `<a class="${className}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  }

  function socialIconLink(key, label, path) {
    const url = links[key];
    if (!url) throw new Error(`Missing Lidex community link: ${key}`);
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Lidex on ${label}">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>
    </a>`;
  }

  function formLink(key, label, className = 'btn') {
    const value = links.forms[key];
    let href = '#community-form-pending';
    let target = '';
    if (value) {
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error(`Community form link "${key}" must use HTTP or HTTPS.`);
      }
      href = url.href;
      target = ' target="_blank" rel="noopener noreferrer"';
    }
    return `<a class="${className}" href="${escapeHtml(href)}" data-community-form="${escapeHtml(key)}"${target}>${label}</a>`;
  }

  function card(icon, title, description, href, action) {
    return `<article class="card community-card">
      <div class="community-icon" aria-hidden="true">${icon}</div>
      <h3>${title}</h3><p>${description}</p>
      ${action ? `<a class="community-card-link" href="${href}">${action} →</a>` : ''}
    </article>`;
  }

  function formCard(icon, title, description, key, action) {
    return `<article class="card community-card">
      <div class="community-icon" aria-hidden="true">${icon}</div>
      <h3>${title}</h3><p>${description}</p>${formLink(key, action, 'btn ghost')}
    </article>`;
  }

  function resourceCard(icon, title, description, key, availability, actionLabel) {
    const url = links.resources[key];
    // wss:// is allowed alongside https:// because the WebSocket endpoint is a
    // real developer resource; it is still a secure scheme.
    if (url && !/^(https|wss):\/\//i.test(url) && (!url.startsWith('/') || url.startsWith('//'))) {
      throw new Error(`Community resource link "${key}" must be HTTPS, WSS or a same-origin path.`);
    }
    const action = url
      ? `<a class="community-resource-action" href="${escapeHtml(url)}"${/^(https|wss):\/\//i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${actionLabel} <span aria-hidden="true">↗</span></a>`
      : `<span class="community-resource-action unavailable">${availability}</span>`;
    const statusClass = ['Available', 'Live'].includes(availability) ? ' available' : ' conditional';
    return `<article class="card community-card community-resource-card">
      <div class="community-resource-top"><div class="community-icon" aria-hidden="true">${icon}</div><span class="community-resource-status${statusClass}">${availability}</span></div>
      <h3>${title}</h3><p>${description}</p>${action}
    </article>`;
  }

  function emptyState(title, description, action = '') {
    return `<div class="community-empty"><h3>${title}</h3><p>${description}</p>${action}</div>`;
  }

  function sectionHeading(title, description = '') {
    return `<div class="community-section-heading"><div><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div></div>`;
  }

  function homePage() {
    const stats = [
      ['—', 'Community members'],
      ['—', 'Active contributors'],
      ['—', 'Ambassadors'],
      ['—', 'Published proposals'],
      ['—', 'Events hosted'],
    ];
    return `<section class="community-hero">
      <div class="eyebrow">The Lidex community</div>
      <h1>Together, we build Lidex.</h1>
      <p>Meet builders, share ideas, learn about the network, and find ways to contribute. Join the public channels to take part in conversations.</p>
      <div class="community-actions">
        ${socialLink('telegram', 'Join the Telegram', 'btn')}
        ${socialLink('x', 'Follow Lidex on X', 'btn ghost')}
      </div>
    </section>
    <section class="community-section">
      ${sectionHeading('Community at a glance', 'Public participation data is not connected to this static website. No live member, activity, or program totals are currently published here.')}
      <div class="community-stat-grid">${stats.map(([value, label]) => `<div class="card community-stat"><span class="stat-label">${label}</span><strong>${value}</strong><span>Not published</span></div>`).join('')}</div>
    </section>
    <section class="community-section">
      ${sectionHeading('Find your place', 'Browse community information and choose how you want to get involved.')}
      <div class="community-grid">${card('✦', 'Announcements', 'Official Lidex updates and notices. No announcements are published on this page yet.', '#/community/announcements', 'View announcements')}
        ${card('◎', 'Discussions', 'Join open conversations through Lidex’s public community channels.', '#/community/discussions', 'Explore discussions')}
        ${card('◇', 'Governance', 'Learn how proposals can be discussed. This page does not conduct votes.', '#/community/governance', 'Read about governance')}
        ${card('↗', 'Ambassadors', 'Discover the ambassador program and its expectations.', '#/community/ambassadors', 'Explore the program')}
        ${card('▦', 'Events', 'Check for published events or suggest one for the community.', '#/community/events', 'View events')}
        ${card('＋', 'Grants', 'Review the grants information. No funding commitments are made here.', '#/community/grants', 'Explore grants')}
      </div>
    </section>
    <section class="community-section community-bottom-cta">
      ${sectionHeading('Ready to get involved?', 'Explore community programs and choose how you would like to participate.')}
      <div class="community-actions"><a class="btn" href="#/community/programs">View programs and applications</a>${socialLink('telegram', 'Join the community', 'btn ghost')}</div>
    </section>`;
  }

  function programsPage() {
    const actions = [
      ['◇', 'Ambassador Programme', 'Help introduce people to Lidex and support the community.', 'ambassador', 'Apply as Ambassador'],
      ['⌘', 'Developer Programme', 'Build applications, infrastructure, integrations, and tools for Lidex.', 'developer', 'Apply as Developer'],
      ['◉', 'Validator Interest', 'Express interest in supporting network security and reliability.', 'validator', 'Express Validator Interest'],
      ['＋', 'Ecosystem Grants', 'Propose a project that can contribute to the Lidex ecosystem.', 'grant', 'Apply for a Grant'],
      ['↔', 'Partnerships', 'Explore collaboration with Lidex as an organisation or project.', 'partnership', 'Become a Partner'],
      ['✦', 'Community Contributors', 'Contribute through education, research, documentation, design, or support.', 'contributor', 'Become a Contributor'],
      ['▦', 'Lidex Events', 'Register your interest in Lidex meetings, workshops, and events.', 'eventRegistration', 'Register for an Event'],
      ['?', 'Contact and Support', 'Contact the Lidex team with a question or support request.', 'support', 'Contact Support'],
    ];
    return `<div class="eyebrow">Get involved</div><h1 class="community-page-title">Programs &amp; Applications</h1>
      <p class="community-page-lede">Choose a Lidex program below to open its application or registration form on Typeform. These links are maintained centrally in the community link configuration.</p>
      <div class="community-grid">${actions.map(([icon, title, description, key, label]) => formCard(icon, title, description, key, label)).join('')}</div>
      <section class="community-section community-policy">
        ${sectionHeading('Reward and support policy', 'Approved participants may qualify for programme-specific support. Applying or participating does not guarantee a reward, grant, or selection.')}
        <p>Depending on the programme, approved participants may receive LDX rewards for verified contributions, milestone-based rewards, recognition, certificates, community badges, ecosystem grants, or development support. Eligibility, verification, available budget, and approval apply. Specific amounts, distribution schedules, and conditions will be shared through official Lidex channels and programme agreements.</p>
        <p>Never provide wallet passwords, private keys, or recovery phrases. Application forms are hosted by Typeform; this website does not collect or store applications.</p>
        <details class="community-consent"><summary>Privacy and consent text for the Typeforms</summary>
          <p>By submitting the external form, you agree that Lidex may use the information provided to review your application, communicate with you, and administer the relevant community programme.</p>
          <p>Your information will be handled according to the applicable Lidex privacy policy. You may contact Lidex on Telegram at <a href="https://t.me/lidexblockchain" target="_blank" rel="noopener noreferrer">@lidexblockchain</a> with questions about your submitted information.</p>
          <p>This statement and a required consent checkbox should be included in each relevant Typeform. Review the external form’s privacy and consent information before submitting.</p>
        </details>
      </section>
      <p class="community-status-note">Questions? Contact Lidex on Telegram: <a href="https://t.me/lidexblockchain" target="_blank" rel="noopener noreferrer">@lidexblockchain</a>.</p>`;
  }

  function announcementsPage() {
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Announcements</h1>
      <p class="community-page-lede">Official notices, product updates, ecosystem news, and community highlights from Lidex.</p>
      <div class="community-chip-list" aria-label="Announcement categories">${['Network updates', 'Ecosystem news', 'Community highlights', 'Maintenance notices'].map((label) => `<span class="community-chip">${label}</span>`).join('')}</div>
      <section class="community-section">${emptyState('No official announcements published yet', 'When Lidex publishes an update, it will appear here. Follow the official channels for current notices.', socialLink('x', 'Follow Lidex on X', 'btn ghost'))}</section>`;
  }

  function discussionsPage() {
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Discussions</h1>
      <p class="community-page-lede">The website does not host a forum, user accounts, or message storage. Join Lidex’s public channels to talk with the community.</p>
      <div class="community-grid two">
        <article class="card community-card"><div class="community-icon" aria-hidden="true">◎</div><h3>Telegram</h3><p>Join public community conversations and ask questions.</p>${socialLink('telegram', 'Open Telegram', 'btn ghost')}</article>
        <article class="card community-card"><div class="community-icon" aria-hidden="true">𝕏</div><h3>Lidex on X</h3><p>Follow public posts and share your thoughts with Lidex.</p>${socialLink('x', 'Visit X', 'btn ghost')}</article>
      </div>
      <section class="community-section">${sectionHeading('Conversation topics')}
        <div class="community-chip-list">${['General community', 'Builders and developers', 'Network updates', 'Ideas and feedback', 'Events and meetups'].map((label) => `<span class="community-chip">${label}</span>`).join('')}</div>
        <p class="community-status-note">These are suggested discussion topics, not live forum categories.</p>
      </section>`;
  }

  function governancePage() {
    const stages = ['Draft an idea', 'Discuss it publicly', 'Revise with feedback', 'Publish an official decision'];
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Governance &amp; LIPs</h1>
      <p class="community-page-lede">Lidex Improvement Proposals (LIPs) can provide a clear way to document and discuss changes. This static page does not register proposals, count votes, or enact governance decisions.</p>
      <section class="community-section">${sectionHeading('Proposal process', 'A suggested discussion flow; it is not an active on-chain governance process.')}
        <ol class="community-steps">${stages.map((stage) => `<li>${stage}</li>`).join('')}</ol>
      </section>
      <section class="community-section">${emptyState('No active proposals published', 'There is no proposal registry or voting system connected to this page. Any decisions will be announced through official Lidex channels.')}</section>
      <section class="community-section community-bottom-cta">${sectionHeading('Have an idea for a LIP?', 'Bring it to the public channels and the discussion can start straight away.')}
        <div class="community-actions">${socialLink('telegram', 'Discuss a proposal on Telegram', 'btn')}${socialLink('x', 'Share it on X', 'btn ghost')}</div></section>`;
  }

  function ambassadorsPage() {
    return `<div class="eyebrow">Community programs</div><h1 class="community-page-title">Lidex Ambassadors</h1>
      <p class="community-page-lede">Ambassadors help people discover Lidex, support builders, share accurate information, and strengthen local communities.</p>
      <div class="community-grid">
        ${card('◇', 'Community advocate', 'Share verified Lidex information and welcome newcomers.', '', '')}
        ${card('⌘', 'Developer advocate', 'Help builders find resources and exchange technical knowledge.', '', '')}
        ${card('◉', 'Regional organizer', 'Connect local communities and suggest inclusive activities.', '', '')}
      </div>
      <section class="community-section">${sectionHeading('What to expect')}
        <div class="community-grid two">
          <article class="card community-card"><h3>Participation</h3><p>Be constructive, respectful, and transparent when representing the project.</p></article>
          <article class="card community-card"><h3>Recognition and rewards</h3><p>Approved participants may qualify for milestone-based LDX rewards or other programme benefits, subject to eligibility, verification, available budget, and approval. Applying does not guarantee selection or rewards.</p></article>
        </div>
      </section>
      <section class="community-section community-bottom-cta">${sectionHeading('Interested in becoming an ambassador?', 'The application button opens the Lidex Ambassador Typeform. Selected participants may qualify for programme benefits or milestone-based rewards, subject to eligibility, verification, available budget, and approval. Applying does not guarantee a reward or selection.')}
        ${formLink('ambassador', 'Ambassador application', 'btn')}</section>`;
  }

  function developerPage() {
    return `<section class="community-hero community-developer-hero">
      <div class="eyebrow">Lidex developer portal</div>
      <h1>Build on Lidex.</h1>
      <p>Explore the Lidex network, build EVM-compatible applications, and help shape the tools and infrastructure developers need.</p>
      <div class="community-actions">
        <a class="btn" href="#community-resources" data-community-scroll="community-resources">Explore developer resources <span aria-hidden="true">↓</span></a>
        <a class="btn ghost" href="#community-developer-programme" data-community-scroll="community-developer-programme">Apply to Build on Lidex <span aria-hidden="true">→</span></a>
      </div>
      <p class="community-resource-note">Mainnet is live: chain ID 72122, public RPC and WebSocket endpoints, and a running explorer. Configuration values below are the ones the network actually serves.</p>
    </section>
    <nav class="community-dev-nav" aria-label="Developer page sections">
      <a href="#community-build" data-community-scroll="community-build">What you can build</a><a href="#community-resources" data-community-scroll="community-resources">Documentation &amp; network</a>
      <a href="#community-contracts" data-community-scroll="community-contracts">Smart contracts</a><a href="#community-tools" data-community-scroll="community-tools">Tools &amp; APIs</a>
      <a href="#community-guides" data-community-scroll="community-guides">Tutorials</a><a href="#community-rpc" data-community-scroll="community-rpc">JSON-RPC</a>
      <a href="#community-grants" data-community-scroll="community-grants">Grants</a><a href="#community-support" data-community-scroll="community-support">Community support</a>
    </nav>
    <section class="community-section" id="community-build">
      ${sectionHeading('What you can build', 'Lidex is an EVM-compatible Layer 1. Explore ideas across the ecosystem; listed categories are opportunities, not a claim that specific products are already deployed.')}
      <div class="community-grid">
        ${card('◈', 'DeFi', 'Explore decentralized finance applications and protocol integrations.', '', '')}
        ${card('⌘', 'Smart contracts', 'Write and test EVM-compatible contracts using Solidity.', '', '')}
        ${card('▧', 'NFTs and digital assets', 'Create token, collection, and multi-token experiences.', '', '')}
        ${card('◉', 'Wallets', 'Connect EVM-compatible wallets to Lidex network deployments.', '', '')}
        ${card('ϟ', 'Infrastructure', 'Contribute to node operations, validators, and network integrations.', '', '')}
        ${card('⚒', 'Developer tools', 'Build explorers, SDKs, APIs, examples, and developer workflows.', '', '')}
      </div>
    </section>
    <section class="community-section" id="community-resources">
      ${sectionHeading('Network configuration', 'Point any EVM tooling at these values. They are served by the live network, and network.json exposes the same data as JSON.')}
      <div class="community-grid two">
        ${resourceCard('◈', 'network.json', 'Machine-readable configuration: chain id, RPC and WebSocket origins, currency, the protocol parameters, and every system contract address. Read this at runtime instead of hardcoding values.', 'rpcConfig', 'Live', 'View network.json')}
        ${resourceCard('↗', 'Public RPC endpoint', 'JSON-RPC over HTTPS, POST only. Serves the eth, net, web3 and fs namespaces. Rate limited per client; larger batches are rejected.', 'rpcEndpoint', 'Live', 'Open RPC endpoint')}
        ${resourceCard('⌁', 'WebSocket endpoint', 'Subscriptions at /ws on wss://ws.lidex.tech — eth_subscribe for new heads and logs. Use this instead of polling for real-time data.', 'apiWebSocket', 'Live', 'Open WebSocket')}
        ${resourceCard('▷', 'Block explorer', 'Browse blocks, transactions, accounts, validators, supply and tokens. The same pages host the token and NFT studio.', 'explorer', 'Live', 'Open explorer')}
      </div>
      <div class="community-command"><span>Chain ID</span><code>72122</code><span>EIP-155 chain id, also reported as 0x119ba</span></div>
      <div class="community-command"><span>RPC</span><code>https://rpc.lidex.tech</code><span>POST JSON-RPC</span></div>
      <div class="community-command"><span>WebSocket</span><code>wss://ws.lidex.tech/ws</code><span>eth_subscribe</span></div>
      <div class="community-command"><span>Health</span><code>https://api.lidex.tech/health</code><span>GET, reports height and sync state</span></div>
      ${sectionHeading('Add LIDEX to a wallet', 'One-click add and switch follow EIP-3085 and EIP-3326, so any injected EVM wallet can be pointed at LIDEX without the user typing a chain id.')}
      <div class="community-grid two">
        <article class="card community-card"><h3>Add or switch in the browser</h3><p class="tiny">Open the explorer and press <b>Add LIDEX network</b> or <b>Switch to LIDEX</b> on the network overview or the wallet tab. The page sends the chain id as the hex quantity a wallet requires, plus the name, currency, RPC and explorer from the live descriptor. If the wallet does not know the chain it is added first, then selected. Works with MetaMask, Trust Wallet, Coinbase Wallet, Rabby, Frame and any injected provider.</p></article>
        <article class="card community-card"><h3>From a dapp</h3><p class="tiny">Call <span class="mono">wallet_switchEthereumChain</span> with <span class="mono">{ chainId: "0x119ba" }</span>. If it answers <span class="mono">4902</span> the chain is not configured: call <span class="mono">wallet_addEthereumChain</span> once and retry the switch. Never send a decimal chain id — a wallet will add a different chain.</p></article>
        <article class="card community-card"><h3>Mobile and hardware wallets</h3><p class="tiny">Add the network by hand with the five values below (network name, RPC URL, chain id, symbol, explorer). A directory listing is prepared for Chainlist, so most wallets will eventually offer LIDEX as a one-tap network.</p></article>
        <article class="card community-card"><h3>Verifying a wallet is on LIDEX</h3><p class="tiny">Call <span class="mono">eth_chainId</span> before signing anything and require <span class="mono">0x119ba</span>. The explorer does this itself: it refuses to build a transaction when the connected wallet reports a different chain.</p></article>
      </div>
      <div class="community-command"><span>EIP-3085 payload</span><code>{"chainId":"0x119ba","chainName":"Lidex Blockchain","nativeCurrency":{"name":"Lidex Coin","symbol":"LDX","decimals":18},"rpcUrls":["https://rpc.lidex.tech"],"blockExplorerUrls":["https://explorer.lidex.tech"]}</code></div>
    </section>
    <section class="community-section" id="community-contracts">
      ${sectionHeading('Smart contract development', 'Contract source files are available in the repository. A dedicated Solidity guide and deployment walkthrough are not published yet.')}
      <div class="community-grid two">
        ${resourceCard('⌘', 'Solidity contract examples', 'Browse the Lidex contract sources, including token and asset factory contracts.', 'solidityContracts', 'Available', 'Browse contract sources')}
        ${resourceCard('⇧', 'Deployment and network guide', 'How the public surface is laid out: DNS, TLS, the nginx hosts, the enable maps that publish them, firewall policy and the release sequence that was used.', 'networkDoc', 'Available', 'Read deployment guide')}
      </div>
    </section>
    <section class="community-section" id="community-rpc">
      ${sectionHeading('JSON-RPC methods', 'The standard EVM namespaces plus an fs namespace for protocol data that no EVM method exposes. Anything that speaks JSON-RPC to Ethereum works here unchanged.')}
      <div class="community-grid two">
        <article class="card community-card"><h3>eth</h3><p class="tiny">Standard EVM methods, including <span class="mono">chainId</span>, <span class="mono">blockNumber</span>, <span class="mono">getBalance</span>, <span class="mono">getCode</span>, <span class="mono">call</span>, <span class="mono">estimateGas</span>, <span class="mono">gasPrice</span>, <span class="mono">feeHistory</span>, <span class="mono">getLogs</span>, <span class="mono">getProof</span>, <span class="mono">sendRawTransaction</span> and the block, transaction and receipt getters.</p></article>
        <article class="card community-card"><h3>net / web3</h3><p class="tiny"><span class="mono">net_version</span>, <span class="mono">net_listening</span>, <span class="mono">net_peerCount</span>, <span class="mono">web3_clientVersion</span>.</p></article>
        <article class="card community-card"><h3>fs — protocol data</h3><p class="tiny"><span class="mono">fs_status</span>, <span class="mono">fs_params</span>, <span class="mono">fs_genesis</span>, <span class="mono">fs_supply</span>, <span class="mono">fs_supplyAudit</span>, <span class="mono">fs_validators</span>, <span class="mono">fs_validator</span>, <span class="mono">fs_stakingParams</span>, <span class="mono">fs_delegations</span>, <span class="mono">fs_rewards</span>, <span class="mono">fs_evidence</span>, <span class="mono">fs_assets</span>, <span class="mono">fs_asset</span>, <span class="mono">fs_account</span>, <span class="mono">fs_addressTransactions</span>, <span class="mono">fs_blocks</span>, <span class="mono">fs_mempool</span>, <span class="mono">fs_communityRound</span>.</p></article>
        <article class="card community-card"><h3>Guidance</h3><p class="tiny">Read <span class="mono">fs_params</span> for gas limits, minimum gas price and staking constants rather than hardcoding them. Use <span class="mono">eth_chainId</span> to verify you are on 72122 before sending anything. Writes go through <span class="mono">eth_sendRawTransaction</span> — the endpoint does not hold keys.</p></article>
      </div>
      <div class="community-command"><span>Try it</span><code>curl -s -X POST https://rpc.lidex.tech/ -H &#39;content-type: application/json&#39; -d &#39;{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}&#39;</code><span>Returns {"result":"0x119ba"}</span></div>
    </section>
    <section class="community-section" id="community-tools">
      ${sectionHeading('Tooling', 'Source, documentation and operational notes. There is no published SDK package; use any Ethereum library against the RPC endpoint.')}
      <div class="community-grid">
        ${resourceCard('⌥', 'Source repository', 'Node, CLI, wallet, explorer and integration source. Includes the ABCI application and the CometBFT deployment scripts.', 'developerRepository', 'Available', 'Open GitHub repository')}
        ${resourceCard('⌘', 'SDKs and integrations', 'No Lidex-specific SDK is published and none is needed. ethers, web3.py and viem work against the RPC endpoint unchanged; point them at chain 72122.', 'developerRepository', 'Use any EVM library', 'Browse integration source')}
        ${resourceCard('▧', 'Validator operations', 'Key ceremony, node identity, single-host topology, recovery and the operational notes for running validators.', 'validatorOperations', 'Available', 'Read validator notes')}
        ${resourceCard('◈', 'Network and domain deployment', 'How the public surface is laid out: DNS, TLS, nginx routing and the loopback-only consensus ports behind it.', 'networkDoc', 'Available', 'Read deployment notes')}
        ${resourceCard('⚑', 'Recovery and benchmarks', 'Chain recovery procedure and measured throughput and latency figures.', 'recoveryDoc', 'Available', 'Read recovery note')}
        ${resourceCard('ϟ', 'Benchmarks', 'EVM read and write benchmark methodology and results.', 'benchmarksDoc', 'Available', 'Read benchmarks')}
      </div>
    </section>
    <section class="community-section" id="community-guides">
      ${sectionHeading('Operational guides', 'The runbooks an operator actually needs: bringing up a network, running validators, recovering a node, and the measured limits.')}
      <div class="community-grid two">
        ${resourceCard('▷', 'Run a local network', 'Start a complete multi-validator network on one machine, with funded accounts and the system contracts deployed, to develop against without touching Mainnet.', 'localDevnetGuide', 'Available', 'Open the devnet script')}
        ${resourceCard('▧', 'Validator operations', 'Key ceremony, node identity, the single-host topology, recovery, and the day-to-day operational notes for running validators.', 'validatorOperations', 'Available', 'Read validator notes')}
        ${resourceCard('⚑', 'Recovery', 'What to do when a node will not start, how state is replayed and verified, and what the key archive contains.', 'recoveryDoc', 'Available', 'Read recovery note')}
        ${resourceCard('ϟ', 'Benchmarks', 'Measured EVM read and write throughput and latency, with the method used to obtain them.', 'benchmarksDoc', 'Available', 'Read benchmarks')}
      </div>
    </section>
    <section class="community-section" id="community-contracts-list">
      ${sectionHeading('System contracts', 'Deployed at genesis and owned by the protocol. Read the live addresses from network.json; the values below are the current Mainnet deployment.')}
      <div class="community-grid two">
        <article class="card community-card"><h3>Asset registry</h3><p class="tiny mono">0xc817e79Af44B5907354573031Ac70f6e13fBA55b</p><p class="tiny">Tracks every asset created through a factory. Ownership is held by the protocol module, so the factory set cannot be changed by any keyholder.</p></article>
        <article class="card community-card"><h3>Factories</h3><p class="tiny">ERC-20, ERC-721 and ERC-1155 creation contracts. Calling <span class="mono">createToken</span> or <span class="mono">createCollection</span> deploys a new contract and registers it.</p></article>
        <article class="card community-card"><h3>Protocol accounts</h3><p class="tiny">Bonding and staking use <span class="mono">0x…F5700001</span>. The community pool, validator reward pool, vesting and fee collector are <span class="mono">F5700002</span>–<span class="mono">F5700005</span>. These hold coin but run no code by design.</p></article>
        <article class="card community-card"><h3>Creating assets</h3><p class="tiny">Encode a call to the factory, or use the studio in the explorer. Deployment costs gas at the network minimum gas price; check <span class="mono">fs_params</span> for the current floor.</p></article>
      </div>
      <div class="community-command"><span>Local development</span><code>npm run devnet</code><span>Run a private network from the repository</span></div>
    </section>
    <section class="community-section" id="community-grants">
      ${sectionHeading('Developer grants and rewards', 'Applications are reviewed under programme eligibility, verification, available budget, milestones, and approval. Applying does not guarantee funding or a reward.')}
      <div class="community-grid two">
        <article class="card community-card"><h3>Build with programme support</h3><p>Developers may apply for an ecosystem grant or propose milestone-based contributions. Any support depends on the approved programme terms.</p><a class="community-resource-action" href="#/community/grants">Learn about Lidex grants <span aria-hidden="true">→</span></a></article>
        <article class="card community-card"><h3>Potential rewards</h3><p>Approved participants may qualify for LDX rewards for verified contributions or agreed milestones. No fixed amount or payment schedule is promised on this page.</p></article>
      </div>
    </section>
    <section class="community-section community-bottom-cta" id="community-support">
      ${sectionHeading('Developer community and support', 'Connect with the community for discussion. Do not share wallet passwords, private keys, or recovery phrases.')}
      <div class="community-actions">${socialLink('telegram', 'Join Lidex on Telegram', 'btn')}${socialLink('x', 'Follow Lidex on X', 'btn ghost')}<a class="btn ghost" href="https://t.me/lidexblockchain" target="_blank" rel="noopener noreferrer">Contact @lidexblockchain</a></div>
    </section>
    <section class="community-section community-bottom-cta" id="community-developer-programme">
      ${sectionHeading('Developer Programme', 'Interested in contributing to Lidex? Apply to join the developer programme. The application opens the Lidex Developer Typeform.')}
      ${formLink('developerPortal', 'Apply to Build on Lidex', 'btn')}
    </section>`;
  }

  function validatorsPage() {
    return `<div class="eyebrow">Network participation</div><h1 class="community-page-title">Validator Interest</h1>
      <p class="community-page-lede">Lidex welcomes individuals and organisations interested in supporting the security, reliability, and decentralisation of its blockchain network.</p>
      <section class="community-section">${emptyState('Express interest in becoming a validator', 'This is an expression of interest only. It does not guarantee validator approval, network access, or staking rewards. Technical requirements will be shared when available.')}</section>
      <section class="community-section community-bottom-cta">${sectionHeading('Share your validator interest', 'The button opens the Lidex Validator Interest Typeform. This is an expression of interest, not a guarantee of validator approval or staking rewards. Never share private keys, wallet passwords, or recovery phrases.')}
        ${formLink('validator', 'Validator interest form', 'btn')}</section>`;
  }

  function partnershipsPage() {
    return `<div class="eyebrow">Ecosystem collaboration</div><h1 class="community-page-title">Partner with Lidex</h1>
      <p class="community-page-lede">Lidex welcomes organisations, businesses, blockchain projects, communities, and service providers interested in working together.</p>
      <section class="community-section">${sectionHeading('Explore collaboration')}
        <div class="community-chip-list">${['Technology integration', 'Community collaboration', 'Marketing and media', 'Ecosystem integration', 'Education', 'Events', 'Business partnerships'].map((item) => `<span class="community-chip">${item}</span>`).join('')}</div>
      </section>
      <section class="community-section community-bottom-cta">${sectionHeading('Propose a partnership', 'The application button opens the Lidex Partnership Typeform. A submission does not guarantee acceptance.')}
        ${formLink('partnership', 'Partnership application', 'btn')}</section>`;
  }

  function eventsPage() {
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Events</h1>
      <p class="community-page-lede">Find Lidex community calls, workshops, developer sessions, and local meetups. Event dates and registration are not connected to this site.</p>
      <div class="community-chip-list" aria-label="Event types">${['Community calls', 'Workshops', 'Developer sessions', 'Local meetups'].map((label) => `<span class="community-chip">${label}</span>`).join('')}</div>
      <section class="community-section">${emptyState('No upcoming events published', 'No dates or registration links are currently available. Follow official Lidex channels for announcements.')}</section>
      <section class="community-section community-bottom-cta">${sectionHeading('Register for an event', 'Event dates are not published yet. Use the registration Typeform to express your interest and follow official Lidex channels for event updates.')}
        ${formLink('eventRegistration', 'Register for an Event', 'btn')}</section>`;
  }

  function grantsPage() {
    const areas = ['Core protocol and infrastructure', 'Developer tooling and integrations', 'Documentation and education', 'Community-led ecosystem projects'];
    return `<div class="eyebrow">Ecosystem programs</div><h1 class="community-page-title">Grants &amp; Programs</h1>
      <p class="community-page-lede">Lidex may support useful work across the ecosystem. This page describes areas of interest only; it does not announce an active grant round or promise funding.</p>
      <section class="community-section">${sectionHeading('Areas of interest')}
        <div class="community-grid two">${areas.map((area) => `<article class="card community-card"><div class="community-icon" aria-hidden="true">＋</div><h3>${area}</h3><p>Project proposals in this area can be shared for consideration when an official program is available.</p></article>`).join('')}</div>
      </section>
      <section class="community-section">${emptyState('No active grant round announced', 'No funding pool, application deadline, award, or grant decision is published here. Approved projects may qualify for support when a programme and its requirements are announced.')}</section>
      <section class="community-section community-bottom-cta">${sectionHeading('Share a project idea', 'Approved projects may qualify for ecosystem funding or milestone-based support, subject to programme eligibility, verification, available budget, and approval. Submission does not guarantee funding.')}
        ${formLink('grant', 'Grant interest form', 'btn')}</section>`;
  }

  function contributorsPage() {
    const work = ['Protocol and client development', 'Developer tools and integrations', 'Documentation and tutorials', 'Testing and quality', 'Community and translations'];
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Contributors</h1>
      <p class="community-page-lede">Lidex benefits from people who build, document, test, and support the ecosystem. This page is informational; it is not a contributor directory or activity tracker.</p>
      <section class="community-section">${sectionHeading('Ways to contribute')}
        <div class="community-chip-list">${work.map((item) => `<span class="community-chip">${item}</span>`).join('')}</div>
      </section>
      <section class="community-section">${emptyState('Public contributor profiles are not available', 'No names, rankings, badges, activity counts, or contribution totals are displayed because a verified directory is not connected.')}</section>
      <p class="community-policy-copy">Verified contributions may qualify for recognition or approved LDX rewards, subject to programme eligibility, verification, available budget, and approval. Applying or contributing does not guarantee a reward.</p>
      <section class="community-section community-bottom-cta">${sectionHeading('Want to contribute?', 'The interest button opens the Lidex Contributor Typeform, or start a conversation in Telegram.')}
        <div class="community-actions">${formLink('contributor', 'Contributor interest', 'btn')}${socialLink('telegram', 'Join Telegram', 'btn ghost')}</div></section>`;
  }

  function helpPage() {
    const faq = [
      ['What is the Lidex community site?', 'These are static information pages. They do not have accounts, a forum backend, application processing, or data storage.'],
      ['Where can I talk with the community?', `Use the official Telegram channel: ${links.telegram}. Public discussion links are also provided on the Discussions page.`],
      ['How do I apply to a program?', 'Choose a program and open its Typeform using the application buttons. Typeform hosts the form; this website does not collect or store application data.'],
      ['Is a governance vote happening here?', 'No. The website does not accept or count votes. Any official governance process will be announced separately.'],
      ['Are grant funds or ambassador rewards guaranteed?', 'No. Approved participants may qualify for LDX rewards, milestone support, recognition, or grants depending on the programme. Eligibility, verification, available budget, and approval apply. Applying does not guarantee a reward.'],
      ['How do I get help with the network?', 'Use the Contact Support button to open the Lidex support Typeform, or review the Lidex public channels. Never send passwords, private keys, or recovery phrases.'],
      ['How is my application information used?', 'When the external Typeform links are configured, each relevant form should include the privacy and consent statement supplied in the Lidex application-form brief. This website does not collect or store applications.'],
    ];
    return `<div class="eyebrow">Community</div><h1 class="community-page-title">Help Center</h1>
      <p class="community-page-lede">Quick answers about Lidex community channels, programs, and what this static website can and cannot do.</p>
      <div class="community-faq-search"><label for="communityFaqSearch">Search help topics</label><input id="communityFaqSearch" type="search" placeholder="Search a question or keyword" autocomplete="off"></div>
      <div class="community-faq-list">${faq.map(([question, answer]) => `<details data-community-faq><summary>${question}</summary><p>${answer}</p></details>`).join('')}</div>
      <p id="communityFaqEmpty" class="community-status-note" hidden>No help topics match that search.</p>
      <section class="community-section community-bottom-cta">${sectionHeading('Still need help?', 'The support button opens the Lidex Contact and Support Typeform. Never include passwords, private keys, or recovery phrases.')}
        <div class="community-actions">${formLink('support', 'Contact Support', 'btn')}<a class="btn ghost" href="https://t.me/lidexblockchain" target="_blank" rel="noopener noreferrer">Telegram @lidexblockchain</a></div></section>`;
  }

  const pageRenderers = {
    home: homePage,
    programs: programsPage,
    announcements: announcementsPage,
    discussions: discussionsPage,
    governance: governancePage,
    ambassadors: ambassadorsPage,
    developers: developerPage,
    validators: validatorsPage,
    partnerships: partnershipsPage,
    events: eventsPage,
    grants: grantsPage,
    contributors: contributorsPage,
    help: helpPage,
  };

  function render(path) {
    const renderer = pageRenderers[path];
    const content = renderer
      ? renderer()
      : `<div class="community-empty"><h1>Community page not found</h1><p>The requested community page does not exist.</p><a class="btn ghost" href="#/community">Back to Community</a></div>`;
    const nav = sections.map(([route, label]) =>
      `<a href="#/community${route === 'home' ? '' : `/${route}`}"${route === path ? ' class="active" aria-current="page"' : ''}>${label}</a>`,
    ).join('');
    return `<div class="community-wrap"><nav class="community-nav" aria-label="Community sections">${nav}</nav>${content}
      <div class="community-form-notice" id="communityFormNotice" role="status" aria-live="polite" hidden></div>
      <footer class="community-section community-muted"><div class="row between"><span>Lidex Community · Independent. Open. Built to last.</span>
        <nav class="social-links" aria-label="Social media">
          ${socialIconLink('x', 'X', 'M18.9 2H22l-6.78 7.75L23.2 22h-6.25l-4.9-7.45L5.52 22H2.4l7.25-8.29L1.8 2h6.4l4.43 6.78L18.9 2Zm-1.1 18h1.73L7.28 3.9H5.42L17.8 20Z')}
          ${socialIconLink('telegram', 'Telegram', 'M21.9 4.2 18.6 20c-.25 1.12-.91 1.4-1.85.87l-5.1-3.76-2.46 2.37c-.27.27-.5.5-1.03.5l.37-5.2 9.46-8.55c.41-.37-.09-.57-.64-.2L5.66 13.4.62 11.83c-1.1-.34-1.12-1.1.23-1.63L20.56 2.6c.91-.34 1.71.22 1.34 1.6Z')}
          ${socialIconLink('linkedin', 'LinkedIn', 'M20.45 2H3.55C2.69 2 2 2.68 2 3.53v16.94c0 .85.69 1.53 1.55 1.53h16.9c.86 0 1.55-.68 1.55-1.53V3.53c0-.85-.69-1.53-1.55-1.53ZM8.06 18.74H5.12V9.25h2.94v9.49ZM6.59 7.95a1.7 1.7 0 1 1 0-3.4 1.7 1.7 0 0 1 0 3.4Zm12.15 10.79H15.8v-4.62c0-1.1-.02-2.51-1.53-2.51-1.53 0-1.76 1.2-1.76 2.43v4.7H9.58V9.25h2.82v1.3h.04c.39-.74 1.35-1.53 2.78-1.53 2.97 0 3.52 1.95 3.52 4.49v5.23Z')}
          ${socialIconLink('youtube', 'YouTube', 'M23.5 6.2a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.51A3.02 3.02 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3.02 3.02 0 0 0 2.12 2.14c1.88.51 9.38.51 9.38.51s7.5 0 9.38-.51a3.02 3.02 0 0 0 2.12-2.14A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8ZM9.55 15.58V8.42L15.82 12l-6.27 3.58Z')}
        </nav></div>
        <p class="community-status-note">Community pages are informational only. No account data, applications, votes, or submissions are collected here.</p>
      </footer></div>`;
  }

  document.addEventListener('click', (event) => {
    const sectionLink = event.target.closest('a[data-community-scroll]');
    if (sectionLink) {
      const section = document.getElementById(sectionLink.dataset.communityScroll);
      if (section) {
        event.preventDefault();
        const top = window.scrollY + section.getBoundingClientRect().top - 100;
        window.scrollTo(0, Math.max(0, top));
        return;
      }
    }
    const anchor = event.target.closest('a[data-community-form]');
    if (!anchor || links.forms[anchor.dataset.communityForm]) return;
    event.preventDefault();
    const notice = document.getElementById('communityFormNotice');
    if (notice) {
      notice.textContent = 'This form is not open yet. The public channels are listed on the Support page and are answered every day.';
      notice.hidden = false;
      notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  window.LidexCommunity = {
    render,
    activate() {
      const search = document.getElementById('communityFaqSearch');
      if (!search) return;
      const items = [...document.querySelectorAll('[data-community-faq]')];
      const empty = document.getElementById('communityFaqEmpty');
      search.addEventListener('input', () => {
        const query = search.value.trim().toLowerCase();
        let visible = 0;
        items.forEach((item) => {
          const matches = item.textContent.toLowerCase().includes(query);
          item.hidden = !matches;
          if (matches) visible += 1;
        });
        empty.hidden = visible > 0;
      });
    },
  };
}());
