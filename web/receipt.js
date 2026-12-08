// Read-only receipt for one closed hedge. Anyone with the link can verify it against Phoenix and Solscan.
const $ = (s) => document.querySelector(s);
const usd = (n) => (n == null || !isFinite(n) ? "n/a" : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (n) => (n == null || !isFinite(n) ? "n/a" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cls = (n) => (n >= 0 ? "pos" : "neg");

const q = new URLSearchParams(location.search);
const owner = q.get("owner") || "";
const id = q.get("id") || "";

$("#copy").onclick = async (e) => {
  e.preventDefault();
  try { await navigator.clipboard.writeText(location.href); e.target.textContent = "Copied"; } catch { e.target.textContent = location.href; }
};

(async () => {
  const box = $("#r");
  try {
    const res = await fetch(`/api/receipt?owner=${encodeURIComponent(owner)}&id=${encodeURIComponent(id)}`);
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    const r = j.receipt;
    const when = (s) => (s ? new Date(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "still open");
    box.innerHTML = `
      <h2>${esc(r.symbol)} hedge · ${esc(r.status)}${r.closeReason && r.closeReason !== "closed" ? ` (${esc(r.closeReason)})` : ""}</h2>
      ${r.sharesPnlEstimate != null ? (r.netPnl >= 0
        ? `<p class="muted small">Loss the hedge absorbed</p><p class="big pos">${usd(r.netPnl)}</p>`
        : `<p class="muted small">Cost of protection</p><p class="big">${usd(-r.netPnl)}</p>`) +
        `<div class="compare"><div><span>Without hedge</span><b class="${cls(r.sharesPnlEstimate)}">${usd(r.sharesPnlEstimate)}</b></div><div><span>With hedge</span><b class="${cls(r.combinedEstimate)}">${usd(r.combinedEstimate)}</b></div></div>` : ""}
      <p>${esc(r.summary)}</p>
      <dl>
        <dt>Opened</dt><dd>${when(r.openedAt)}</dd>
        <dt>Closed</dt><dd>${when(r.closedAt)}</dd>
        <dt>Weekends covered</dt><dd>${r.weekendsCovered}</dd>
        <dt>Short size</dt><dd>${r.size} (${usd(r.notionalUsd)})</dd>
        <dt>Entry → exit</dt><dd>${usd(r.entry)} → ${usd(r.exit)} (${pct(r.movePct)})</dd>
        <dt>Hedge realized P&amp;L</dt><dd class="${cls(r.realizedPnl)}">${usd(r.realizedPnl)}</dd>
        <dt>Funding</dt><dd class="${cls(r.funding)}">${usd(r.funding)}</dd>
        <dt>Fees</dt><dd>${usd(r.fees)}</dd>
        <dt>Hedge net</dt><dd class="${cls(r.netPnl)}"><b>${usd(r.netPnl)}</b></dd>
        <dt>Same-size shares (est.)</dt><dd class="${cls(r.sharesPnlEstimate ?? 0)}">${usd(r.sharesPnlEstimate)}</dd>
      </dl>
      <p class="small muted">Shares estimate uses perp prices and ignores the xStock/perp basis. Wallet <a href="https://solscan.io/account/${esc(owner)}" target="_blank" rel="noopener">${esc(owner.slice(0, 4))}…${esc(owner.slice(-4))}</a> · position ${esc(r.positionId)}.</p>`;
    document.title = `${r.symbol} protection receipt · Weekend Shield`;
    const text = r.sharesPnlEstimate != null
      ? `My ${r.symbol} xStocks over the weekend: ${usd(r.sharesPnlEstimate)} without a hedge, ${usd(r.combinedEstimate)} with Weekend Shield (Phoenix perp hedge, signed in Solflare).`
      : `Protecting my ${r.symbol} xStocks with Weekend Shield.`;
    $("#share").href = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(location.href)}`;
  } catch (e) {
    box.innerHTML = `<p class="neg">Could not load this receipt: ${esc(e.message)}</p>`;
  }
})();
