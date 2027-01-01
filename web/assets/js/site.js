/* LIDEX website — shared frontend logic
   Live data is fetched at runtime from the real mainnet RPC.
   If the RPC is unreachable, fields show "Live data temporarily unavailable"
   with a link to the explorer. No simulated data is ever shown. */

(function () {
  'use strict';

  const RPC_ENDPOINTS = [
    'https://rpc.lidex.tech',
  ];
  const EXPLORER_URL = 'https://explorer.lidex.tech';

  /* ---------- low-level JSON-RPC ---------- */
  let rpcSeq = 0;
  const FETCH_TIMEOUT = 8000; // 8s — fail fast so the UI doesn't hang

  function fetchWithTimeout(url, options) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    return fetch(url, { ...options, signal: ctrl.signal })
      .finally(() => clearTimeout(timer));
  }

  async function rpcCall(method, params, endpoint) {
    const base = endpoint || RPC_ENDPOINTS[0];
    const res = await fetchWithTimeout(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcSeq, method, params: params || [] }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || 'RPC error');
    return data.result;
  }

  /* Try each endpoint in order; returns first success, or throws. */
  async function rpc(method, params) {
    let lastErr;
    for (const ep of RPC_ENDPOINTS) {
      try { return await rpcCall(method, params, ep); }
      catch (err) { lastErr = err; }
    }
    throw lastErr;
  }

  /* ---------- Explorer API fallback ---------- */
  /* When the RPC is unreachable, try the Explorer's public API for
     block height, chain info, and validator count. */
  async function explorerFetch(path) {
    const res = await fetchWithTimeout(EXPLORER_URL + path, {
      headers: { 'Accept': 'application/json' },
    });
    if (!res.ok) throw new Error('Explorer HTTP ' + res.status);
    return res.json();
  }

  const UNAVAILABLE = 'Live data temporarily unavailable';

  /* ---------- live data bundle ---------- */
  async function fetchLiveData() {
    const out = { unavailable: false, error: null, fetchedAt: new Date() };
    let rpcOk = false;

    try {
      const [blockHex, chainHex, status, validators] = await Promise.all([
        rpc('eth_blockNumber'),
        rpc('eth_chainId'),
        rpc('fs_status').catch(() => null),
        rpc('fs_validators').catch(() => null),
      ]);
      rpcOk = true;
      out.blockNumber = blockHex ? BigInt(blockHex).toString(10) : null;
      out.chainId = chainHex ? parseInt(chainHex, 16) : null;
      out.status = status;
      out.txCount = status && status.txCount != null ? status.txCount : null;
      out.validatorCount = Array.isArray(validators) ? validators.length : null;
      // Latest block time
      if (blockHex) {
        try {
          const block = await rpc('eth_getBlockByNumber', [blockHex, false]);
          out.blockTime = block && block.timestamp ? block.timestamp : null;
        } catch { out.blockTime = null; }
      }
    } catch (err) {
      out.error = String(err && err.message ? err.message : err);
    }

    /* If RPC failed entirely, try Explorer API for what we can get */
    if (!rpcOk) {
      try {
        // Try common Explorer API endpoints
        const stats = await explorerFetch('/api/v1/stats').catch(() => null);
        const chain = await explorerFetch('/api/v1/chain').catch(() => null);
        const blocks = await explorerFetch('/api/v1/blocks?limit=1').catch(() => null);

        if (stats) {
          if (stats.latestHeight != null) out.blockNumber = String(stats.latestHeight);
          if (stats.totalTx != null) out.txCount = stats.totalTx;
        }
        if (chain && chain.chainId != null) {
          out.chainId = parseInt(chain.chainId, 16) || parseInt(chain.chainId, 10) || null;
        }
        if (blocks && blocks.data && blocks.data[0]) {
          const b = blocks.data[0];
          if (b.height != null) out.blockNumber = String(b.height);
          if (b.timestamp != null) out.blockTime = b.timestamp;
        }
        // If we got anything from Explorer, mark as available
        if (out.blockNumber != null || out.chainId != null) {
          out.unavailable = false;
          out.source = 'Explorer API';
          return out;
        }
      } catch { /* Explorer also unreachable */ }
    }

    out.unavailable = true;
    return out;
  }

  /* ---------- renderers ---------- */
  function fmtNum(n) {
    if (n == null || n === '') return '—';
    const num = Number(n);
    if (!Number.isFinite(num)) return '—';
    return num.toLocaleString('en-US');
  }

  function fmtTime(tsHex) {
    if (!tsHex) return null;
    try {
      const d = new Date(parseInt(tsHex, 16) * 1000);
      return d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    } catch { return null; }
  }

  function timeAgo(tsHex) {
    if (!tsHex) return '';
    try {
      const secs = Math.max(0, Math.floor(Date.now() / 1000) - parseInt(tsHex, 16));
      if (secs < 60) return secs + 's ago';
      if (secs < 3600) return Math.floor(secs / 60) + 'm ago';
      if (secs < 86400) return Math.floor(secs / 3600) + 'h ago';
      return Math.floor(secs / 86400) + 'd ago';
    } catch { return ''; }
  }

  /* Populate all elements carrying data-live attributes. */
  function renderLive(data) {
    const avail = !data.unavailable;
    const setVal = (id, text, cls) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.classList.toggle('unavailable', !!cls);
      if (cls) el.title = UNAVAILABLE;
    };

    // Live strip
    setVal('liveBlock', avail ? fmtNum(data.blockNumber) : UNAVAILABLE, !avail);
    setVal('liveTx', avail && data.txCount != null ? fmtNum(data.txCount) : UNAVAILABLE, !avail || data.txCount == null);
    setVal('liveValidators', avail && data.validatorCount != null ? fmtNum(data.validatorCount) : UNAVAILABLE, !avail || data.validatorCount == null);
    setVal('liveChainId', avail && data.chainId ? String(data.chainId) : UNAVAILABLE, !avail || !data.chainId);
    setVal('liveBlockTime', avail ? (fmtTime(data.blockTime) || UNAVAILABLE) : UNAVAILABLE, !avail || !data.blockTime);
    setVal('liveUpdated', avail ? data.fetchedAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : UNAVAILABLE, !avail);

    // Mark unavailable cells
    document.querySelectorAll('[data-live-cell]').forEach((el) => {
      const key = el.getAttribute('data-live-cell');
      const val = el.querySelector('[data-live-val]');
      if (!val) return;
      const isAvail = !data.unavailable && val.textContent !== UNAVAILABLE;
      el.classList.toggle('unavailable', !isAvail);
    });

    // Update the chain-id check badge
    const chainBadge = document.getElementById('chainCheck');
    if (chainBadge) {
      if (!avail) {
        chainBadge.textContent = 'Chain check unavailable';
        chainBadge.className = 'badge neutral';
      } else if (data.chainId === 72122) {
        chainBadge.textContent = 'Chain ID verified · 72122';
        chainBadge.className = 'badge live';
      } else {
        chainBadge.textContent = 'Unexpected chain ID: ' + data.chainId;
        chainBadge.className = 'badge neutral';
      }
    }
  }

  /* ---------- page boot ---------- */
  async function boot() {
    // Mobile nav toggle
    const toggle = document.querySelector('.nav-toggle');
    const nav = document.querySelector('.nav');
    if (toggle && nav) {
      toggle.addEventListener('click', () => nav.classList.toggle('open'));
    }

    // Highlight active nav link
    const path = location.pathname.split('/').pop() || 'index.html';
    document.querySelectorAll('.nav a').forEach((a) => {
      const href = a.getAttribute('href');
      if (href === path || (path === 'index.html' && href === 'index.html')) {
        a.classList.add('active');
      }
    });

    // Copy buttons
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.getAttribute('data-copy'));
        if (!target) return;
        const text = target.textContent;
        const done = () => {
          const old = btn.textContent;
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = old; }, 1400);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(done);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch {}
          document.body.removeChild(ta);
          done();
        }
      });
    });

    // Documents search filter
    const search = document.getElementById('docsSearch');
    if (search) {
      search.addEventListener('input', () => {
        const q = search.value.trim().toLowerCase();
        document.querySelectorAll('.doc-card').forEach((card) => {
          const text = (card.textContent || '').toLowerCase();
          card.style.display = (!q || text.includes(q)) ? '' : 'none';
        });
        document.querySelectorAll('.docs-cat-head').forEach((h) => {
          const next = h.nextElementSibling;
          let anyVisible = false;
          if (next) {
            next.querySelectorAll('.doc-card').forEach((c) => { if (c.style.display !== 'none') anyVisible = true; });
          }
          h.parentElement.style.display = anyVisible ? '' : 'none';
        });
      });
    }

    // Live data
    const hasLive = document.querySelector('[data-live-cell], #liveBlock, #liveUpdated');
    if (hasLive) {
      const data = await fetchLiveData();
      renderLive(data);
      // Refresh every 15s so the strip stays current.
      setInterval(async () => {
        const fresh = await fetchLiveData();
        renderLive(fresh);
      }, 15000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.LIDEX_LIVE = { fetchLiveData, rpc, UNAVAILABLE, EXPLORER_URL };
})();
