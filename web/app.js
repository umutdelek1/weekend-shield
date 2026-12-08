// Weekend Shield front-end. No build step. The wallet signs; the server only builds unsigned txs and relays signed ones.
const $ = (s) => document.querySelector(s);
const log = (m) => { $("#log").textContent = `${new Date().toLocaleTimeString()}  ${m}\n` + $("#log").textContent; };
const usd = (n) => (n == null || !isFinite(n) ? "n/a" : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (n, d = 2) => (n == null || !isFinite(n) ? "n/a" : `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let wallet = null;
let owner = null;
let cfg = { caps: { maxNotionalUsd: 2000, maxLeverage: 3 } };

/** Plain-language versions of common wallet / chain errors. */
function friendly(msg) {
  const m = String(msg || "");
  if (/reject|denied|declined|cancel/i.test(m)) return "You cancelled the request in your wallet. Nothing was sent.";
  if (/blockhash not found|block height exceeded|expired/i.test(m)) return "The transaction expired before it was sent (about 1 minute). Press the button again to rebuild it.";
  if (/insufficient (funds|lamports)|0x1\b/i.test(m)) return "Not enough SOL in the wallet for the network fee. Add a little SOL and retry.";
  if (/6028|Insufficient balance/i.test(m)) return "Not enough USDC in the wallet for this deposit.";
  if (/429|rate.?limit/i.test(m)) return "The network is busy (rate limited). Wait a few seconds and retry.";
  return m;
}

const sharedGets = new Map();
/** GET with in-page de-duplication (60 s): the exposure card and the holding cards reuse the same responses. */
function shared(path) {
  const hit = sharedGets.get(path);
  if (hit && Date.now() - hit.at < 60_000) return hit.p;
  const p = api(path).catch((e) => { sharedGets.delete(path); throw e; });
  sharedGets.set(path, { at: Date.now(), p });
  return p;
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.data = j.data; throw e; }
  return j;
}

function pickProvider() {
  // Solflare in-app browser injects window.solflare; fall back to the generic injected provider.
  // TODO: Wallet Standard (navigator wallets) discovery for other wallets.
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.backpack?.isBackpack) return window.backpack;
  if (window.solana) return window.solana;
  return null;
}

async function loadWeb3() {
  // Bundled locally (web/vendor), only to (de)serialize the VersionedTransaction for the wallet.
  if (!window.solanaWeb3) throw new Error("web3 bundle not loaded");
  return window.solanaWeb3;
}
const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
const bytesToB64 = (u) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };

async function signAndSend(txB64) {
  const { VersionedTransaction } = await loadWeb3();
  const tx = VersionedTransaction.deserialize(b64ToBytes(txB64));
  const signed = await wallet.signTransaction(tx);
  const res = await api("/api/send", { signedTx: bytesToB64(signed.serialize()) });
  log(`Sent: ${res.signature} — waiting for confirmation…`);
  // Wait until the transaction is confirmed on chain (or fails), so the UI never claims success too early.
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const s = await api(`/api/status?sig=${res.signature}`).catch(() => null);
    if (!s) continue;
    if (s.err) throw new Error(`Transaction failed on chain: ${JSON.stringify(s.err)}. Nothing changed. See ${res.explorer}`);
    if (s.ok) { log(`Confirmed: ${res.explorer}`); return { ...res, confirmed: true }; }
  }
  log(`Not confirmed after 30 s. It may still land, or the blockhash expired: check ${res.explorer} before retrying.`);
  return { ...res, confirmed: false };
}

$("#connect").onclick = async () => {
  wallet = pickProvider();
  if (!wallet) {
    const here = encodeURIComponent(cfg.publicBaseUrl || location.href);
    $("#who").innerHTML = `No wallet found. Open this page inside Solflare: <a href="https://solflare.com/ul/v1/browse/${here}?ref=${here}">open in Solflare</a>.`;
    return;
  }
  try {
    await wallet.connect();
    owner = wallet.publicKey.toString();
    $("#who").textContent = `Connected: ${owner.slice(0, 4)}…${owner.slice(-4)}`;
    $("#connect").textContent = "Refresh";
    $("#preview").hidden = true;
    await Promise.all([loadRisk(), loadHoldings(), loadPositions(), loadReceipts()]);
  } catch (e) { log(`Connect failed: ${friendly(e.message)}`); }
};

const isAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Read-only view of any wallet (pasted address or ?wallet= link): risk, holdings, hedges, receipts. Nothing can be signed. */
async function watch(addr) {
  addr = String(addr || "").trim();
  if (!isAddress(addr)) { $("#who").textContent = "That does not look like a Solana wallet address."; return; }
  wallet = null;
  owner = addr;
  document.querySelectorAll("#preview .chip").forEach((c) => c.classList.remove("on"));
  const link = `${location.origin}/?wallet=${addr}`;
  try { history.replaceState(null, "", `/?wallet=${addr}`); } catch {}
  $("#who").innerHTML = `Read-only view of <b>${esc(addr.slice(0, 4))}…${esc(addr.slice(-4))}</b>. To protect it, open this page in that wallet and connect. <a href="#" id="copyWatch">Copy link to this check</a>`;
  $("#copyWatch").onclick = (ev) => { ev.preventDefault(); navigator.clipboard?.writeText(link).then(() => log("Link copied.")).catch(() => log(link)); };
  await Promise.all([loadRisk(), loadHoldings(), loadPositions(), loadReceipts()]);
}
$("#watchForm").onsubmit = (ev) => { ev.preventDefault(); watch($("#watchAddr").value); };

/** Mirror of core.portfolioRisk (src/core.ts, unit-tested; also served as GET /api/risk). Per weekend, summed across holdings. */
function portfolioRisk(items, o) {
  const totalUsd = items.reduce((s, x) => s + x.valueUsd, 0);
  const weeks = new Map();
  const perItem = items.map((x) => {
    const notional = Math.min(o.maxNotionalUsd, x.valueUsd * o.ratio);
    let worstLossUsd = 0;
    for (const g of x.gaps) {
      const day = new Date(g.reopenTime).toISOString().slice(0, 10);
      const w = weeks.get(day) ?? { reopenTime: g.reopenTime, unhedged: 0, hedged: 0 };
      const un = (x.valueUsd * g.gapPct) / 100;
      w.unhedged += un; w.hedged += un - (notional * g.gapPct) / 100;
      weeks.set(day, w);
      worstLossUsd = Math.min(worstLossUsd, un);
    }
    return { symbol: x.symbol, xstock: x.xstock, valueUsd: x.valueUsd, sharePct: totalUsd > 0 ? (x.valueUsd / totalUsd) * 100 : 0, notionalUsd: notional, worstLossUsd };
  });
  const rows = [...weeks.values()];
  const worst = rows.reduce((m, r) => (r.unhedged < m.unhedged ? r : m), rows[0] ?? { reopenTime: 0, unhedged: 0, hedged: 0 });
  const hedgeNotionalUsd = perItem.reduce((s, x) => s + x.notionalUsd, 0);
  return {
    totalUsd, weekends: rows.length, ratio: o.ratio, leverage: o.leverage, hedgeNotionalUsd, marginUsd: hedgeNotionalUsd / o.leverage,
    worstWeekend: { reopenTime: worst.reopenTime, unhedgedUsd: Math.min(0, worst.unhedged), hedgedUsd: Math.min(0, worst.hedged) },
    downWeekends: rows.filter((r) => r.unhedged < 0).length,
    items: perItem.sort((a, b) => a.worstLossUsd - b.worstLossUsd),
  };
}

/** Whole-wallet weekend exposure, computed in the page from the same (edge-cached) data the holding cards load. */
async function loadRisk() {
  const box = $("#riskSummary");
  box.innerHTML = `<div class="card muted small">Checking this wallet's weekend exposure…</div>`;
  const forOwner = owner;
  try {
    const { holdings } = await shared(`/api/holdings?owner=${owner}`);
    const real = holdings.filter((h) => !h.demo);
    if (!real.length) { box.innerHTML = ""; return; }
    // Draw as each holding's data arrives (cold caches can take a while); a failed holding doesn't block the rest.
    const rows = [];
    let failed = 0;
    const draw = () => {
      if (owner !== forOwner) return; // the user switched wallets meanwhile
      const pending = real.length - rows.length - failed;
      if (!rows.length) { box.innerHTML = `<div class="card muted small">Checking this wallet's weekend exposure… (0/${real.length} holdings)</div>`; return; }
      drawRisk(box, rows, pending, failed);
    };
    draw();
    await Promise.all(real.map(async (h) => {
      try {
        const [m, st] = await Promise.all([shared(`/api/market?symbol=${h.phoenix}`), shared(`/api/weekend-stats?symbol=${h.phoenix}&weeks=8`)]);
        const price = m.xstockPrice ?? m.markPrice;
        rows.push({ symbol: h.phoenix, xstock: h.xstock, valueUsd: h.amount * price, gaps: st.gaps ?? [], suggested: st.suggested?.leverage ?? 2 });
      } catch { failed++; }
      draw();
    }));
    if (!rows.length) box.innerHTML = `<div class="card muted small">Weekend exposure unavailable right now (market data did not load). Try Refresh.</div>`;
  } catch (e) { box.innerHTML = `<div class="card muted small">Weekend exposure unavailable: ${esc(e.message)}</div>`; }
}

function drawRisk(box, rows, pending, failed) {
  {
    // one leverage for the whole wallet: the most conservative per-holding suggestion
    const p = portfolioRisk(rows, { ratio: 0.5, leverage: Math.min(2, ...rows.map((r) => r.suggested)), maxNotionalUsd: cfg.caps?.maxNotionalUsd ?? 2000 });
    if (p.totalUsd < 1 && !pending) { box.innerHTML = ""; return; } // only dust
    const day = p.worstWeekend.reopenTime ? new Date(p.worstWeekend.reopenTime).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
    const top = p.items[0];
    const mine = !!wallet;
    box.innerHTML = `
      <div class="card riskcard">
        <h2>${mine ? "Your" : "This wallet's"} weekend exposure</h2>
        <div class="grid">
          <div><span>xStocks held</span><b>${usd(p.totalUsd)}</b></div>
          <div><span>Worst of the last ${p.weekends} weekends${day ? ` (Mon ${esc(day)})` : ""}</span><b class="${p.worstWeekend.unhedgedUsd < 0 ? "neg" : ""}">${usd(p.worstWeekend.unhedgedUsd)}</b></div>
          <div><span>Same weekend with ${Math.round(p.ratio * 100)}% protected</span><b>${usd(p.worstWeekend.hedgedUsd)}</b></div>
          <div><span>Margin to protect it all (${Math.round(p.ratio * 100)}% at ${p.leverage}x)</span><b>${usd(p.marginUsd)}</b> USDC</div>
        </div>
        <p class="small muted">Down on ${p.downWeekends} of ${p.weekends} weekends.${top && p.items.length > 1 ? ` Biggest gap risk: <b>${esc(top.xstock)}</b> (${top.sharePct.toFixed(0)}% of the wallet, worst weekend ${usd(top.worstLossUsd)}).` : ""} Phoenix perp prices; ignores funding, fees and basis.${p.items.some((x) => x.notionalUsd < x.valueUsd * p.ratio - 0.01) ? " Hedge size is capped per position." : ""}</p>
        ${pending ? `<p class="small muted">Loading ${pending} more holding${pending > 1 ? "s" : ""}… (numbers update as they arrive)</p>` : ""}
        ${failed ? `<p class="small muted">${failed} holding${failed > 1 ? "s" : ""} could not be loaded and ${failed > 1 ? "are" : "is"} not included.</p>` : ""}
        ${mine ? `<p class="small">Protect each holding below. The suggested leverage is the highest that kept a safe liquidation cushion through every one of those weekends.</p>` : ""}
      </div>`;
  }
}

/** All supported xStocks side by side (public data, cached at the edge). */
async function loadCompare() {
  const box = $("#compare");
  try {
    const { rows } = await api("/api/compare");
    const ok = rows.filter((r) => !r.error).sort((a, b) => (b.meanAbsGapPct ?? 0) - (a.meanAbsGapPct ?? 0));
    if (!ok.length) { box.textContent = "Comparison unavailable right now."; return; }
    const earn = (x) => (x == null ? "n/a" : `<span class="${x <= 0 ? "pos" : "neg"}">${x <= 0 ? "+" : "-"}${usd(Math.abs(x)).replace("-", "")}</span>`);
    box.innerHTML = `<div class="cmpWrap"><table class="cmp">
      <thead><tr><th>xStock</th><th>Avg move</th><th>Worst drop</th><th>Worst jump</th><th>Short funding<br>per $1k/wknd</th><th>Suggested</th></tr></thead>
      <tbody>${ok.map((r) => `<tr class="click" tabindex="0" data-sym="${esc(r.symbol)}">
        <td><b>${esc(r.xstock)}</b>${r.earnings?.soon ? ` <span class="earn">earnings ${esc(r.earnings.date)}</span>` : ""}</td>
        <td>${r.meanAbsGapPct == null ? "n/a" : `${r.meanAbsGapPct.toFixed(1)}%`}</td>
        <td class="neg">${pct(r.worstDownPct, 1)}</td>
        <td class="pos">${pct(r.worstUpPct, 1)}</td>
        <td>${earn(r.fundingPer1k)}</td>
        <td>${r.suggestedLeverage}x</td></tr>`).join("")}</tbody></table></div>
      <p class="small muted">Funding: + means a short earned it (average over the same 8 weeks; can change). Suggested = highest leverage whose liquidation cushion the worst weekend high used at most 60% of.</p>`;
    box.querySelectorAll("tr.click").forEach((tr) => {
      const go = () => {
        const sym = tr.dataset.sym;
        if (!owner) { preview(sym); $("#holdings").scrollIntoView({ behavior: "smooth", block: "start" }); return; }
        const card = [...document.querySelectorAll("#holdings .card")].find((c) => c.dataset.sym === sym);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        else log(`This wallet holds no ${sym} xStock. Weekend Shield only protects stock you own.`);
      };
      tr.onclick = go;
      tr.onkeydown = (ev) => { if (ev.key === "Enter") go(); };
    });
  } catch (e) { box.textContent = `Comparison unavailable: ${e.message}`; }
}

async function loadHoldings() {
  const { holdings } = await shared(`/api/holdings?owner=${owner}`);
  const box = $("#holdings");
  box.innerHTML = holdings.length ? "" : `<div class="card muted">No supported xStocks found in this wallet.</div>`;
  for (const h of holdings) {
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.sym = h.phoenix;
    el.innerHTML = `<h2>${esc(h.xstock)} ${h.demo ? '<span class="tag">Demo</span>' : ""}</h2><p class="muted small">Loading ${esc(h.phoenix)} perp data…</p>`;
    box.appendChild(el);
    renderHolding(el, h).catch((e) => { el.querySelector("p").textContent = `Market data unavailable: ${e.message}`; });
  }
}

async function renderHolding(el, h) {
  const m = await shared(`/api/market?symbol=${h.phoenix}`);
  const price = m.xstockPrice ?? m.markPrice;
  if (h.demoUsd && price > 0) h.amount = Math.round((h.demoUsd / price) * 1000) / 1000;
  const value = h.amount * price;
  const f = m.funding30d;
  const g = m.lastWeekendGap;
  el.innerHTML = `
    <h2>${esc(h.xstock)} <span class="hName">${esc(h.name)}</span>${h.demo ? `<span class="tag">${h.demoUsd ? "Preview" : "Demo"}</span>` : ""}</h2>
    <p class="hSub">${h.demoUsd ? "Sample position" : "You hold"}: <b>${h.amount.toLocaleString()} ${esc(h.xstock)}</b>, worth <b>${usd(value)}</b></p>
    <div class="grid figs">
      <div><span>Last weekend gap</span><b class="${g && g.gapPct < 0 ? "neg" : g ? "pos" : ""}">${g ? pct(g.gapPct) : "n/a"}</b></div>
      <div><span>Short funding per $1k, one weekend</span><b>${m.weekendCostPer1kUsd ? fundingWords(m.weekendCostPer1kUsd) : "n/a"}</b></div>
      <div><span>Perp vs xStock price</span><b>${pct(m.basisPct)}</b>${m.basisPct != null && Math.abs(m.basisPct) > 2 ? ' <em class="neg">wide: protection less precise right now</em>' : ""}</div>
    </div>
    <p class="small muted hMeta">Phoenix perp ${esc(m.exchangeSymbol)} at ${usd(m.markPrice)}, xStock at ${usd(m.xstockPrice)}. Funding is the 30-day history and can change.</p>
    ${m.weekendCostPer1kUsd && m.weekendCostPer1kUsd.expected < 0 ? `<p class="pill">Right now a short <b>earns</b> funding: about ${usd(-m.weekendCostPer1kUsd.expected)} per $1k per weekend.</p>` : ""}
    ${earningsLine(m.earnings, h.phoenix)}
    <div class="stats small muted">Loading the last 8 weekends…</div>
    <section class="ticket">
      <h3>Size your hedge</h3>
      <label>Hedge ratio <b class="ratioV">50%</b></label>
      <input type="range" class="ratio" min="25" max="100" step="5" value="50" aria-label="Hedge ratio, percent of the position">
      <label>Leverage <b class="levV">2x</b></label>
      <input type="range" class="lev" min="1" max="${m.caps.maxLeverage}" step="0.5" value="2" aria-label="Leverage">
      <div class="suggest" hidden></div>
      <p class="sizeTxt"></p>
      <div class="bt small"></div>
      ${h.demoUsd || (!wallet && !h.demo) ? '<button class="secondary quoteBtn">Show what the hedge would look like</button><div class="summary quote" hidden></div>' : ""}
      ${h.demo ? '' : wallet ? '<button class="preview">Reduce weekend risk</button>' : ''}
      <div class="fund" hidden></div>
      <div class="confirm" hidden>
        <div class="summary"></div>
        <button class="sign">Sign and open hedge</button>
        <button class="secondary cancel">Cancel</button>
      </div>
    </section>
    ${h.demo ? '<p class="small muted">' + (h.demoUsd ? 'Preview of a $1,000 position with live Phoenix data. Open this page in Solflare and connect to protect xStocks you own.' : 'Demo card: data is real, but hedging is disabled because this wallet holds no supported xStock. Weekend Shield only protects stock you own.') + '</p>'
      : wallet ? '' : '<p class="small muted">Read-only view: open this page in this wallet (Solflare) and connect to protect it.</p>'}
    <button class="secondary replayBtn">Replay last weekend</button>
    <div class="small replay"></div>`;
  const ratio = el.querySelector(".ratio"), lev = el.querySelector(".lev");
  const notional = () => Math.min(m.caps.maxNotionalUsd, value * ratio.value / 100);
  const upd = () => {
    el.querySelector(".ratioV").textContent = `${ratio.value}%`;
    el.querySelector(".levV").textContent = `${lev.value}x`;
    el.querySelector(".sizeTxt").textContent = `Short ~${usd(notional())} of ${m.exchangeSymbol}, margin ~${usd(notional() / lev.value)}${value * ratio.value / 100 > m.caps.maxNotionalUsd ? ` (capped at ${usd(m.caps.maxNotionalUsd)})` : ""}.`;
  };
  let stats = null;
  const statsBox = el.querySelector(".stats");
  const btBox = el.querySelector(".bt");
  const drawStats = () => {
    if (!stats) return;
    const s = stats.stats;
    if (!s) { statsBox.textContent = "Not enough history for weekend statistics yet."; return; }
    const L = Number(lev.value);
    const liqPct = (1 / L - 0.05) * 100;
    const moves = stats.gaps.map((g) => Math.max(g.gapPct, g.maxUpPct ?? g.gapPct));
    const hit = moves.filter((m) => m >= liqPct).length;
    const worstUse = Math.max(0, ...moves) / liqPct * 100;
    statsBox.innerHTML = `<h3>Last ${s.weekends} weekends <span>Friday US close to Monday US open</span></h3>
      ${gapBars(stats.gaps)}
      <p>Average move <b>${s.meanAbsGapPct.toFixed(2)}%</b>, worst drop <b class="neg">${pct(s.worstDownPct)}</b>, worst jump <b class="pos">${pct(s.worstUpPct)}</b>. A 100% hedge would have saved up to <b>${usd(s.per1k.worstLossAvoided)}</b> per $1k on the worst weekend.</p>
      <p>At <b>${L}x</b> the short is liquidated by a ~${liqPct.toFixed(0)}% rise. That happened on <b class="${hit ? "neg" : "pos"}">${hit} of ${s.weekends}</b> weekends; the closest call used ${worstUse.toFixed(0)}% of that cushion.</p>`;
    const bt = backtest(stats, Number(ratio.value) / 100, L);
    btBox.innerHTML = `<h4>If you had hedged every weekend <span>${ratio.value}% at ${L}x, per $1,000 held</span></h4>
      <div class="grid bt"><div><span>Worst weekend</span><b class="neg">${usd(bt.worst.unhedged)}</b><i>becomes</i><b>${usd(bt.worst.hedged)}</b></div>
      <div><span>Weekend swings</span><b>${Math.abs(bt.swingCutPct).toFixed(0)}% ${bt.swingCutPct >= 0 ? "smaller" : "larger"}</b></div>
      <div><span>Funding the hedge earned</span><b class="${bt.totals.funding >= 0 ? "pos" : "neg"}">${usd(bt.totals.funding)}</b></div>
      <div><span>Trading fees</span><b>${usd(bt.totals.fees)}</b></div></div>
      <p class="btNote">8-weekend total: ${usd(bt.totals.unhedged)} unhedged vs ${usd(bt.totals.hedged)} hedged${bt.liquidations ? ` · <b class="neg">${bt.liquidations} liquidation${bt.liquidations > 1 ? "s" : ""}</b> at this leverage` : ""}. A hedge also gives up gains in up weeks. Phoenix prices; ignores basis.</p>`;
  };
  const drawSuggest = () => {
    const s = stats?.suggested;
    const box = el.querySelector(".suggest");
    if (!s || !s.weekends) { box.hidden = true; return; }
    const on = Number(lev.value) === s.leverage;
    box.hidden = false;
    box.innerHTML = `<p><b>Suggested: ${s.leverage}x.</b> The biggest rise against the short in the last ${s.weekends} weekends (${pct(s.worstUpPct, 1)} at its weekend high) would have used ${s.cushionUsedPct.toFixed(0)}% of its liquidation cushion${s.withinLimit ? "" : " (history was rough: keep the size small)"}. Lower leverage locks more margin and gives more cushion.</p>
      ${on ? "" : `<button class="secondary useSuggest">Use ${s.leverage}x</button>`}`;
    const b = box.querySelector(".useSuggest");
    if (b) b.onclick = () => { lev.value = String(s.leverage); lev.dispatchEvent(new Event("input")); };
  };
  shared(`/api/weekend-stats?symbol=${h.phoenix}&weeks=8`).then((r) => { stats = r; drawStats(); drawSuggest(); }).catch((e) => { statsBox.textContent = `Weekend statistics unavailable: ${e.message}`; });
  ratio.oninput = lev.oninput = () => { upd(); drawStats(); drawSuggest(); }; upd();
  const ep = el.querySelector(".earnPreset");
  if (ep) ep.onclick = () => {
    ratio.value = "100"; lev.value = "2"; ratio.dispatchEvent(new Event("input"));
    (el.querySelector("button.preview") ?? el.querySelector(".quoteBtn"))?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const qb = el.querySelector(".quoteBtn");
  if (qb) qb.onclick = async () => {
    try {
      const r = await api(`/api/quote?symbol=${h.phoenix}&notional=${Math.round(notional() * 100) / 100}&leverage=${lev.value}`);
      const box = el.querySelector(".quote");
      box.textContent = "PREVIEW — no transaction is built.\n" + r.summary;
      box.hidden = false;
    } catch (e) { log(`Quote failed: ${e.message}`); }
  };
  let pending = null;
  const previewBtn = el.querySelector(".preview");
  if (previewBtn) previewBtn.onclick = async () => {
    if (!$("#attest").checked) return log("Please confirm the eligibility and risk checkbox at the top first.");
    const req = { owner, symbol: h.phoenix, notionalUsd: Math.round(notional() * 100) / 100, leverage: Number(lev.value) };
    const show = (p) => { pending = p; el.querySelector(".summary").textContent = p.summary; el.querySelector(".confirm").hidden = false; el.querySelector(".fund").hidden = true; };
    try {
      show(await api("/api/build-hedge", req));
    } catch (e) {
      if (!e.data?.needDepositUsd) return log(`Cannot build hedge: ${e.message}`);
      // Not enough margin in Phoenix but enough USDC in the wallet: offer to move it in the same approval.
      const fund = el.querySelector(".fund");
      fund.hidden = false;
      fund.innerHTML = `<p class="small">${esc(e.message)}</p><button class="addAndHedge">Add ${usd(e.data.needDepositUsd)} USDC and hedge</button>`;
      fund.querySelector(".addAndHedge").onclick = async () => {
        try {
          show(await api("/api/build-hedge", { ...req, withDeposit: true }));
        } catch (e2) {
          if (!e2.data?.separate) return log(`Cannot build hedge: ${e2.message}`);
          // Too big for one transaction: deposit first (approval 1), then rebuild the hedge (approval 2).
          try {
            const dep = await api("/api/build-collateral", { owner, direction: "deposit", usd: e2.data.needDepositUsd });
            const d1 = await signAndSend(dep.tx);
            if (!d1.confirmed) return log("Deposit not confirmed yet; wait a moment, then press Reduce weekend risk again.");
            log("Deposit confirmed. Building the hedge…");
            show(await api("/api/build-hedge", req));
          } catch (e3) { log(`Deposit or hedge failed: ${friendly(e3.message)}`); }
        }
      };
    }
  };
  el.querySelector(".cancel").onclick = () => { el.querySelector(".confirm").hidden = true; pending = null; };
  el.querySelector(".sign").onclick = async () => {
    if (!pending) return;
    try {
      const r = await signAndSend(pending.tx);
      el.querySelector(".summary").innerHTML = `${r.confirmed ? "Hedge confirmed on chain." : "Hedge sent (not confirmed yet)."} <a href="${r.explorer}" target="_blank" rel="noopener">View on Solscan</a>. Its filled size appears under <b>Your Phoenix account &amp; hedges</b> below.<br>${reminderLink(h.phoenix)} so you remember to close it after the reopen.`;
      setTimeout(loadPositions, 4000);
    } catch (e) { log(`Hedge failed: ${friendly(e.message)}`); }
    pending = null;
  };
  el.querySelector(".replayBtn").onclick = async () => {
    try {
      const r = await api(`/api/replay?symbol=${h.phoenix}&value=${value}&ratio=${ratio.value / 100}`);
      el.querySelector(".replay").innerHTML = r.gap
        ? `Last weekend ${esc(m.exchangeSymbol)} moved ${pct(r.gap.gapPct)} (Fri US close ${usd(r.gap.fridayClose)} → Mon US open ${usd(r.gap.reopenOpen)}).<br>
           Unhedged: <b class="${r.unhedged >= 0 ? "pos" : "neg"}">${usd(r.unhedged)}</b> · With ${ratio.value}% hedge: <b class="${r.hedged >= 0 ? "pos" : "neg"}">${usd(r.hedged)}</b>
           <span class="muted">(ignores basis, funding, fees)</span>`
        : "Not enough candle data for last weekend.";
    } catch (e) { log(`Replay failed: ${e.message}`); }
  };
}

async function loadPositions() {
  const box = $("#positions");
  try {
    const p = await api(`/api/positions?owner=${owner}`);
    const acct = p.exists
      ? `<div class="grid"><div><span>Phoenix margin (free)</span>${usd(p.availableCollateralUsd)}</div><div><span>Wallet USDC</span>${usd(p.walletUsdc)}</div></div>
         <div class="row"><input class="amt" type="number" min="1" step="1" inputmode="decimal" placeholder="USDC"><button class="secondary dep">Deposit</button><button class="secondary wd">Withdraw</button></div>`
      : `<p>No Phoenix account for this wallet yet: open <a href="https://phoenix.trade" target="_blank" rel="noopener">phoenix.trade</a> once to create it.</p>`;
    const cards = p.hedges.map((x) => {
      const over = x.coveragePct != null && x.coveragePct > 102;
      const near = x.liqDistancePct != null && x.liqDistancePct < 15;
      return `
      <div class="card ${over || near ? "warnbox" : ""}">
        <b>${esc(x.symbol)}</b> short ${Math.abs(x.baseUnits)} · entry ${usd(x.entryPriceUsd)} · uPnL ${usd(x.unrealizedPnlUsd)}
        <div class="grid small"><div><span>Covers</span>${x.coveragePct == null ? "n/a" : `${x.coveragePct.toFixed(0)}% of your ${x.heldUnits} shares`}</div><div><span>Liquidation</span>${usd(x.liquidationPriceUsd)}${x.liqDistancePct == null ? "" : ` (+${x.liqDistancePct.toFixed(0)}% away)`}</div></div>
        ${over ? `<p class="small neg">The hedge is now larger than the shares you hold (did you sell some?). Close it to avoid an unprotected short.</p>` : ""}
        ${near ? `<p class="small neg">Price is close to this hedge's liquidation. Your shares gained, but consider closing it to keep the margin.</p>` : ""}
        <div class="small">${reminderLink(x.baseSymbol ?? x.symbol.replace(/[-_]?PERP$|[-_]USD$/i, ""))}</div>
        <button class="secondary close" data-sym="${esc(x.symbol)}" data-sub="${Number(x.subaccountIndex)}">Close hedge</button>
      </div>`;
    }).join("");
    const nudge = p.hedges.some((x) => x.weekendPassed) && !usMarketsClosedForWeekend()
      ? `<div class="card warnbox small"><b>US markets are open.</b> The weekend gap your hedge was protecting against has passed. Close them unless you want to keep protection (funding keeps running).</div>`
      : "";
    box.innerHTML = acct + nudge + (cards || `<p>No open hedges.</p>`);
    if (!wallet) box.querySelectorAll(".row, button.close").forEach((n) => n.remove()); // read-only view: nothing to sign
    const amt = () => Number(box.querySelector(".amt")?.value || 0);
    const move = (direction) => async () => {
      try {
        const r = await api("/api/build-collateral", { owner, direction, usd: amt() });
        if (!confirm(r.summary)) return;
        const s = await signAndSend(r.tx);
        log(`${direction === "deposit" ? "Deposit" : "Withdrawal"} sent: ${s.explorer}`);
        setTimeout(loadPositions, 4000);
      } catch (e) { log(`${direction} failed: ${friendly(e.message)}`); }
    };
    box.querySelector(".dep")?.addEventListener("click", move("deposit"));
    box.querySelector(".wd")?.addEventListener("click", move("withdraw"));
    box.querySelectorAll(".close").forEach((b) => (b.onclick = () => closeHedge(b.dataset.sym, Number(b.dataset.sub))));
  } catch (e) { box.textContent = `Could not load hedges: ${e.message}`; }
}

/** Mirror of core.backtestWeekends (src/core.ts, unit-tested): hedge every weekend at ratio/leverage, per $1,000. */
function backtest(st, ratio, lev) {
  const N = 1000 * ratio, liqMove = (1 / lev - 0.05) * 100, fee = st.takerFee ?? 0.00035;
  const rows = st.gaps.map((g) => {
    const hours = (g.reopenTime - g.fridayCloseTime) / 3600e3;
    const unhedged = 10 * g.gapPct;
    const liquidated = Math.max(g.gapPct, g.maxUpPct ?? g.gapPct) >= liqMove;
    const hedgePnl = liquidated ? -N / lev : -N * g.gapPct / 100;
    const funding = liquidated ? 0 : N * (g.fundingPctPerHour ?? st.meanFundingPctPerHour ?? 0) / 100 * hours;
    const fees = -2 * N * fee;
    return { unhedged, hedged: unhedged + hedgePnl + funding + fees, funding, fees, liquidated };
  });
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const sd = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / (xs.length || 1); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length || 1)); };
  return {
    totals: { unhedged: sum("unhedged"), hedged: sum("hedged"), funding: sum("funding"), fees: sum("fees") },
    worst: { unhedged: Math.min(0, ...rows.map((r) => r.unhedged)), hedged: Math.min(0, ...rows.map((r) => r.hedged)) },
    swingCutPct: rows.length ? (1 - sd(rows.map((r) => r.hedged)) / (sd(rows.map((r) => r.unhedged)) || 1)) * 100 : 0,
    liquidations: rows.filter((r) => r.liquidated).length,
  };
}

function fundingWords(f) {
  const verb = (x) => (x <= 0 ? "earn" : "pay");
  const head = `you ${verb(f.expected)} ~${usd(Math.abs(f.expected))}`;
  if (Math.abs(f.high - f.low) < 0.01) return head;
  if (f.high <= 0) return `${head} (${usd(-f.high)}–${usd(-f.low)})`;
  if (f.low >= 0) return `${head} (${usd(f.low)}–${usd(f.high)})`;
  return `${head} (earn ${usd(-f.low)} to pay ${usd(f.high)})`;
}

function earningsLine(e, sym) {
  if (!e) return "";
  const d = new Date(e.protectBy);
  const protect = d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const when = e.time === "amc" ? "after the close" : e.time === "bmo" ? "before the open" : "(time TBA)";
  const ics = `<a href="/api/reminder.ics?symbol=${encodeURIComponent(sym)}&kind=earnings" download>Remind me before earnings</a>`;
  const icsAfter = `<a href="/api/reminder.ics?symbol=${encodeURIComponent(sym)}&kind=earnings-close" download>Remind me to close after the gap</a>`;
  return e.soon
    ? `<div class="card warnbox small"><b>Earnings in ${Math.max(0, e.daysToProtect)} day${e.daysToProtect === 1 ? "" : "s"}</b>: ${esc(e.date)} ${when}. Gaps like this are what Weekend Shield is for — protect before the US close (${protect} your time).
       <div class="row" style="margin-top:8px"><button class="secondary earnPreset">Earnings preset: 100% at 2x</button></div>${ics} · ${icsAfter}</div>`
    : `<p class="small muted">Next earnings: <b>${esc(e.date)}</b> ${when} (protect before the US close: ${protect} your time) · ${ics}</p>`;
}

function reminderLink(sym) {
  return `<a href="/api/reminder.ics?symbol=${encodeURIComponent(sym)}" download>Add a Monday-open reminder</a>`;
}

// Tiny inline bar chart of weekend gaps, oldest left. Down = red, up = green.
function gapBars(gaps) {
  if (!gaps.length) return "";
  const g = [...gaps].reverse();
  const up = Math.max(0, ...g.map((x) => x.gapPct)), dn = Math.max(0, ...g.map((x) => -x.gapPct));
  const range = Math.max(1, up + dn);
  const w = 48, P = 120, top = 18, H = top + P + 34;
  const zero = top + (up / range) * P;
  const bars = g.map((x, i) => {
    const h = Math.max(1.5, Math.abs(x.gapPct) / range * P);
    const y = x.gapPct >= 0 ? zero - h : zero;
    const d = new Date(x.reopenTime).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const cx = i * w + w / 2;
    const vy = x.gapPct >= 0 ? y - 5 : y + h + 12;
    return `<rect x="${i * w + 9}" y="${y.toFixed(1)}" width="${w - 18}" height="${h.toFixed(1)}" class="${x.gapPct >= 0 ? "barUp" : "barDown"}"><title>Monday ${d}: ${pct(x.gapPct)}</title></rect>` +
      `<text x="${cx}" y="${vy.toFixed(1)}" class="glabel ${x.gapPct >= 0 ? "pos" : "neg"}">${x.gapPct >= 0 ? "+" : ""}${x.gapPct.toFixed(1)}%</text>` +
      `<text x="${cx}" y="${H - 6}" class="gdate">${d}</text>`;
  }).join("");
  return `<svg class="gaps" viewBox="0 0 ${g.length * w} ${H}" role="img" aria-label="Weekend gaps, oldest to newest"><line x1="0" x2="${g.length * w}" y1="${zero.toFixed(1)}" y2="${zero.toFixed(1)}" class="axis"/>${bars}</svg>`;
}

async function loadReceipts() {
  const box = $("#receipts");
  try {
    const { receipts } = await api(`/api/receipts?owner=${owner}`);
    const closed = receipts.filter((r) => r.status === "closed");
    if (!closed.length) { box.textContent = "No closed hedges yet. After you close one, its receipt appears here."; return; }
    box.innerHTML = closed.map((r) => `
      <div class="card">
        <b>${esc(r.symbol)}</b> · ${new Date(r.openedAt).toLocaleDateString()} → ${new Date(r.closedAt).toLocaleDateString()}
        · shares ≈ ${usd(r.sharesPnlEstimate)} · hedge ${usd(r.netPnl)} · <b>net ≈ ${usd(r.combinedEstimate)}</b>
        <a href="/receipt.html?owner=${owner}&id=${encodeURIComponent(r.positionId)}">Open receipt</a>
      </div>`).join("");
  } catch (e) { box.textContent = `Could not load receipts: ${e.message}`; }
}

async function closeHedge(exchangeSymbol, subaccountIndex) {
  const symbol = cfg.allowedSymbols.find((s) => exchangeSymbol.toUpperCase().startsWith(s)) ?? exchangeSymbol;
  try {
    // close exactly the hedge that was tapped (each isolated hedge lives in its own subaccount)
    const u = await api("/api/build-unwind", { owner, symbol, ...(Number.isInteger(subaccountIndex) ? { subaccountIndex } : {}) });
    if (!confirm(u.summary)) return;
    const r = await signAndSend(u.tx);
    log(`Closed: ${r.explorer}`);
    setTimeout(() => { loadPositions(); loadReceipts(); }, 4000);
  } catch (e) { log(`Close failed: ${friendly(e.message)}`); }
}

// Wallet-free preview: real market data for a sample $1,000 position, hedging disabled.
function preview(sym) {
  const x = PREVIEW.find((p) => p.phoenix === sym) ?? PREVIEW[0];
  document.querySelectorAll("#preview .chip").forEach((c) => c.classList.toggle("on", c.dataset.sym === x.phoenix));
  const box = $("#holdings");
  box.innerHTML = "";
  const el = document.createElement("div");
  el.className = "card";
  el.innerHTML = `<h2>${esc(x.xstock)} <span class="tag">Preview</span></h2><p class="muted small">Loading live ${esc(x.phoenix)} data…</p>`;
  box.appendChild(el);
  renderHolding(el, { ...x, amount: 0, demo: true, demoUsd: 1000 }).catch((e) => { el.querySelector("p").textContent = `Market data unavailable: ${e.message}`; });
}
const PREVIEW = [
  { xstock: "NVDAx", phoenix: "NVDA", name: "NVIDIA" }, { xstock: "TSLAx", phoenix: "TSLA", name: "Tesla" },
  { xstock: "AAPLx", phoenix: "AAPL", name: "Apple" }, { xstock: "SPYx", phoenix: "SPY", name: "S&P 500 ETF" },
  { xstock: "QQQx", phoenix: "QQQ", name: "Nasdaq-100 ETF" }, { xstock: "GOOGLx", phoenix: "GOOGL", name: "Alphabet" },
];
$("#preview .chips").innerHTML = PREVIEW.map((p) => `<button class="chip" data-sym="${p.phoenix}">${p.xstock}</button>`).join("");
document.querySelectorAll("#preview .chip").forEach((c) => (c.onclick = () => preview(c.dataset.sym)));
{
  const here = encodeURIComponent(location.origin);
  $("#openSolflare").href = `https://solflare.com/ul/v1/browse/${here}?ref=${here}`;
}
// ?wallet=ADDRESS: shareable read-only risk check. Otherwise, desktop / no injected wallet (e.g. a judge
// opening the link): show the preview right away.
{
  const w = new URLSearchParams(location.search).get("wallet");
  if (w) { $("#watchAddr").value = w; watch(w); }
  else if (!pickProvider()) preview("NVDA");
}
loadCompare();

api("/api/config").then((c) => { cfg = c; weekendClock(); }).catch(() => {});

/** The current/next US market break from the server's NYSE calendar (weekends, holidays, early closes). */
function marketBreak() {
  const b = cfg.marketBreak;
  if (b && b.reopenAt > Date.now()) return { ...b, active: Date.now() >= b.closeAt };
  // fallback before /api/config arrives: plain Fri 21:00 UTC -> Mon 14:30 UTC (winter times)
  const now = new Date();
  const fri = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ((5 - now.getUTCDay() + 7) % 7), 21));
  if (fri <= now) fri.setUTCDate(fri.getUTCDate() + 7);
  const lastFri = fri.getTime() - 7 * 24 * 3600e3, lastMon = lastFri + (2 * 24 + 17.5) * 3600e3;
  const active = now >= lastFri && now < lastMon;
  return active ? { closeAt: lastFri, reopenAt: lastMon, active, holidays: [], long: false } : { closeAt: fri.getTime(), reopenAt: fri.getTime() + (2 * 24 + 17.5) * 3600e3, active, holidays: [], long: false };
}
const usMarketsClosedForWeekend = () => marketBreak().active;

// Countdown to the next US market close before a weekend/holiday, and the reopen where the gap prints.
function weekendClock() {
  const b = marketBreak(), now = Date.now();
  const fmt = (ms) => { const h = Math.floor(ms / 3600e3); return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${Math.floor(ms / 60e3) % 60}m`; };
  const at = (t) => new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const hol = b.holidays?.length ? b.holidays.join(" + ") : "";
  $("#clock").textContent = b.active
    ? `US markets are closed${hol ? ` for ${hol}` : ""}. They reopen ${at(b.reopenAt)} (in ${fmt(b.reopenAt - now)}): that is when the gap prints.`
    : b.long
      ? `Long weekend ahead${hol ? ` (${hol})` : ""}: US markets close ${at(b.closeAt)}${b.earlyClose ? " (early close)" : ""} and stay shut ${Math.round(b.hours)}h until ${at(b.reopenAt)}. Protect before the close: in ${fmt(b.closeAt - now)}.`
      : `US markets close for the weekend in ${fmt(b.closeAt - now)}. Protect before then; unwind after the ${new Date(b.reopenAt).toLocaleDateString(undefined, { weekday: "long" })} open.`;
}
weekendClock(); setInterval(weekendClock, 60_000);

// Hero: last weekend's real gaps (cached public market data).
(async () => {
  const box = $("#heroGaps");
  const rows = await Promise.all(["TSLA", "NVDA", "SPY"].map((s) => shared(`/api/market?symbol=${s}`).then((m) => ({ s, g: m.lastWeekendGap?.gapPct })).catch(() => null)));
  const ok = rows.filter((r) => r && Number.isFinite(r.g));
  if (!ok.length) return;
  box.innerHTML = `<span class="hgLabel">Last weekend, Fri close → Mon open (Phoenix perps)</span>` +
    ok.map((r) => `<span class="hg ${r.g < 0 ? "down" : "up"}"><b>${r.s}</b> ${r.g >= 0 ? "+" : ""}${r.g.toFixed(1)}%</span>`).join("");
})();
