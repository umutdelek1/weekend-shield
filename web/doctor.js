// Runs GET /api/doctor and shows a copyable report. Read-only: the wallet field takes a public address only.
const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
if (q.get("owner")) $("#w").value = q.get("owner");
try { if (!$("#w").value) $("#w").value = localStorage.getItem("ws-owner") || ""; } catch {}

$("#run").onclick = async () => {
  const owner = $("#w").value.trim();
  try { localStorage.setItem("ws-owner", owner); } catch {}
  $("#run").disabled = true;
  $("#sum").textContent = "Running… (up to ~30 s)";
  $("#out").textContent = "";
  $("#copy").hidden = true;
  try {
    const r = await fetch(`/api/doctor${owner ? `?owner=${encodeURIComponent(owner)}` : ""}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    $("#out").textContent = j.report;
    $("#sum").innerHTML = j.fails
      ? `<b class="neg">${j.fails} FAIL, ${j.warns} WARN</b>: copy the report and send it to Claude / your agent.`
      : j.warns ? `<b>0 FAIL, ${j.warns} WARN</b>: read the WARN lines; most are expected before a live test.` : `<b class="pos">All checks passed.</b>`;
    $("#copy").hidden = false;
  } catch (e) {
    $("#sum").innerHTML = `<b class="neg">${String(e.message).replace(/[<>&]/g, "")}</b>`;
  } finally { $("#run").disabled = false; }
};
$("#copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("#out").textContent); $("#copy").textContent = "Copied"; }
  catch { const r = document.createRange(); r.selectNodeContents($("#out")); getSelection().removeAllRanges(); getSelection().addRange(r); }
};
