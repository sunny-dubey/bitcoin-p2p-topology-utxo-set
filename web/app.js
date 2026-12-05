/* Reachable Bitcoin Nodes Map: public mode.
 * Static data:  data/nodes.json (rebuilt by a GitHub Action), data/history.json (from local chain.db)
 * Live data:    Blockstream Esplora REST API, polled (CORS-enabled, no key)
 */
const API = "https://blockstream.info/api";
const POLL = { recent: 6000, mempool: 15000, tip: 15000 };

const $ = (id) => document.getElementById(id);
const tip = $("tooltip");
const fmt = {
  int: d3.format(","),
  si: (n) => d3.format(".3~s")(n).replace("G", "B"),
  pct: d3.format(".0%"),
  btc: (sats) => (sats / 1e8).toLocaleString(undefined, { maximumFractionDigits: sats >= 1e8 ? 2 : 6 }),
  age: (s) => (s < 60 ? `${Math.floor(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s`
                                              : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`),
};

/* ---------- tooltip ---------- */
function showTip(evt, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const pad = 14, r = tip.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + r.width > innerWidth) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight) y = evt.clientY - r.height - pad;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
const hideTip = () => { tip.hidden = true; };

/* ---------- horizontal bar list (single series; values direct-labeled) ---------- */
function bars(el, rows, { accent = false, valueFmt = fmt.int, total } = {}) {
  const max = d3.max(rows, (r) => r[1]) || 1;
  el.innerHTML = "";
  for (const [name, v] of rows) {
    const row = document.createElement("div");
    row.className = "bar" + (accent ? " accent" : "");
    const share = total ? ` (${fmt.pct(v / total)})` : "";
    row.innerHTML = `<span class="name" title="${name}">${name}</span>
      <span class="track"><span class="fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="val">${valueFmt(v)}</span>`;
    row.addEventListener("mousemove", (e) => showTip(e, `${name}<br><b>${valueFmt(v)}</b>${share}`));
    row.addEventListener("mouseleave", hideTip);
    el.appendChild(row);
  }
}

/* ---------- world map of nodes ---------- */
async function drawMap(nodes) {
  const el = $("map");
  const world = await d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json");
  const land = topojson.feature(world, world.objects.countries);
  const W = 960, H = 505;
  const proj = d3.geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: "Sphere" });
  const path = d3.geoPath(proj);

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`)
    .attr("preserveAspectRatio", "xMidYMid meet");
  const g = svg.append("g");
  g.append("g").selectAll("path").data(land.features).join("path").attr("class", "land").attr("d", path);

  const pts = nodes.points.map(([lat, lon, n, city, cc, client]) => ({ lat, lon, n, city, cc, client }));
  const r = d3.scaleSqrt().domain([1, d3.max(pts, (p) => p.n)]).range([2.2, 16]);
  const dots = g.append("g").selectAll("circle")
    .data(pts.sort((a, b) => b.n - a.n))       // big first, small on top
    .join("circle").attr("class", "node")
    .attr("cx", (p) => proj([p.lon, p.lat])[0]).attr("cy", (p) => proj([p.lon, p.lat])[1])
    .attr("r", (p) => r(p.n))
    .on("mousemove", (e, p) => showTip(e,
      `<b>${fmt.int(p.n)}</b> node${p.n > 1 ? "s" : ""}<br>${p.city || "Unknown city"}${p.cc ? ", " + p.cc : ""}` +
      `<br><span style="opacity:.75">mostly ${p.client}</span>`))
    .on("mouseleave", hideTip);

  svg.call(d3.zoom().scaleExtent([1, 12]).on("zoom", ({ transform }) => {
    g.attr("transform", transform);
    dots.attr("r", (p) => r(p.n) / Math.sqrt(transform.k)).attr("stroke-width", 1 / transform.k);
  }));
}

function renderNodes(nodes) {
  const unmapped = nodes.total - nodes.mapped;
  $("t-nodes").textContent = fmt.int(nodes.total);
  $("map-meta").textContent = `snapshot ${new Date(nodes.snapshot_ts * 1000).toUTCString().slice(5, 22)} UTC`;
  $("map-note").textContent =
    `${fmt.int(nodes.mapped)} clearnet nodes placed at ${fmt.int(nodes.points.length)} locations. ` +
    `${fmt.int(unmapped)} more (${fmt.pct(unmapped / nodes.total)}) run on Tor or I2P and can't be mapped. ` +
    `Scroll to zoom, hover a dot for details.`;
  const netNames = { tor: "Tor (.onion)", i2p: "I2P", ipv4: "IPv4", ipv6: "IPv6", other: "Other" };
  bars($("networks"), Object.entries(nodes.networks).map(([k, v]) => [netNames[k] || k, v]), { total: nodes.total });
  const s = nodes.services || {};
  bars($("services"), [["Full history (since 2009)", s.full || 0], ["Pruned (recent blocks only)", s.pruned || 0]],
       { total: nodes.total });
  bars($("countries"), nodes.countries, { accent: true, total: nodes.mapped });
  bars($("orgs"), nodes.orgs.slice(0, 10), { total: nodes.mapped });
  bars($("clients"), nodes.clients.slice(0, 10), { total: nodes.total });
}

/* ---------- line chart with crosshair tooltip (one series, one axis) ---------- */
function lineChart(el, dates, values, { log = false, valueFmt = fmt.si, events = [], refLine } = {}) {
  const box = el.getBoundingClientRect();
  const W = Math.max(300, box.width), H = box.height, m = { t: 16, r: 8, b: 22, l: 44 };
  const data = dates.map((d, i) => ({ d, v: values[i] })).filter((p) => p.v > 0 || !log);
  const x = d3.scaleUtc().domain(d3.extent(data, (p) => p.d)).range([m.l, W - m.r]);
  const y = (log ? d3.scaleLog() : d3.scaleLinear())
    .domain(log ? d3.extent(data, (p) => p.v) : [0, d3.max(data, (p) => p.v)]).nice().range([H - m.b, m.t]);

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4, log ? "~s" : undefined).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(W / 90).tickSizeOuter(0));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickFormat((v) => (log && !Number.isInteger(Math.log10(v)) ? "" : fmt.si(v))).tickSize(0))
    .call((g) => g.select(".domain").remove());

  if (refLine) svg.append("line").attr("class", "cross").attr("stroke-dasharray", "4 3")
    .attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(refLine)).attr("y2", y(refLine));

  for (const ev of events) {
    const ex = x(ev.date);
    const g = svg.append("g").attr("class", "event");
    g.append("line").attr("x1", ex).attr("x2", ex).attr("y1", m.t - 6).attr("y2", H - m.b);
    g.append("text").attr("x", ex + 3).attr("y", m.t - 6).text(ev.short);
  }

  svg.append("path").datum(data).attr("class", "line")
    .attr("d", d3.line().x((p) => x(p.d)).y((p) => y(p.v)));

  const cross = svg.append("line").attr("class", "cross").attr("y1", m.t).attr("y2", H - m.b).style("opacity", 0);
  const dot = svg.append("circle").attr("class", "marker").attr("r", 4).style("opacity", 0);
  const bisect = d3.bisector((p) => p.d).center;
  svg.append("rect").attr("x", m.l).attr("y", 0).attr("width", W - m.l - m.r).attr("height", H)
    .attr("fill", "transparent")
    .on("mousemove", (e) => {
      const [mx] = d3.pointer(e);
      const p = data[bisect(data, x.invert(mx))];
      cross.attr("x1", x(p.d)).attr("x2", x(p.d)).style("opacity", 1);
      dot.attr("cx", x(p.d)).attr("cy", y(p.v)).style("opacity", 1);
      showTip(e, `${d3.utcFormat("%b %-d, %Y")(p.d)}<br><b>${valueFmt(p.v)}</b>`);
    })
    .on("mouseleave", () => { cross.style("opacity", 0); dot.style("opacity", 0); hideTip(); });
}

function renderHistory(h) {
  const dates = h.days.map((s) => new Date(s + "T00:00:00Z"));
  const short = { "1st halving": "H1", "2nd halving": "H2", "3rd halving": "H3", "4th halving": "H4",
                  "SegWit activates": "SegWit", "Taproot activates": "Taproot" };
  const events = h.events.filter((e) => short[e.label])
    .map((e) => ({ date: new Date(e.day + "T00:00:00Z"), short: short[e.label] }));
  $("hist-meta").textContent =
    `${fmt.int(h.total_tx)} transactions in ${fmt.int(h.tip.height + 1)} blocks · decoded at height ${fmt.int(h.tip.height)}`;

  const draw = () => {
    for (const id of ["c-tx", "c-hash", "c-diff", "c-blocks"]) $(id).innerHTML = "";
    lineChart($("c-tx"), dates, h.tx, { events, valueFmt: (v) => `${fmt.int(v)} txs` });
    lineChart($("c-hash"), dates, h.hashrate.map((v) => v / 1e18), { log: true, events,
      valueFmt: (v) => `${d3.format(".3~g")(v)} EH/s` });
    lineChart($("c-diff"), dates, h.difficulty, { log: true, events, valueFmt: (v) => d3.format(".3~s")(v) });
    lineChart($("c-blocks"), dates, h.blocks, { refLine: 144, valueFmt: (v) => `${v} blocks` });
  };
  draw();
  let t; addEventListener("resize", () => { clearTimeout(t); t = setTimeout(draw, 200); });

  // table view (per year)
  const years = d3.rollups(h.days.map((d, i) => i), (idx) => ({
    blocks: d3.sum(idx, (i) => h.blocks[i]), tx: d3.sum(idx, (i) => h.tx[i]),
    diff: h.difficulty[idx[idx.length - 1]],
  }), (i) => h.days[i].slice(0, 4));
  $("hist-table").innerHTML = `<table><thead><tr><th>Year</th><th>Blocks</th><th>Transactions</th>
    <th>Difficulty (year end)</th></tr></thead><tbody>${years.map(([y, r]) =>
    `<tr><td>${y}</td><td>${fmt.int(r.blocks)}</td><td>${fmt.int(r.tx)}</td><td>${d3.format(".3~s")(r.diff)}</td></tr>`
  ).join("")}</tbody></table>`;
}

/* ---------- live: Esplora ---------- */
const getJSON = (p) => fetch(API + p).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
const getText = (p) => fetch(API + p).then((r) => r.text());

const POOLS = ["Foundry USA", "AntPool", "ViaBTC", "F2Pool", "Binance", "MARA", "SpiderPool", "Luxor",
  "SECPOOL", "Braiins", "SBI Crypto", "OCEAN", "Poolin", "BTC.com", "Ultimus", "Titan", "WhitePool",
  "Mining Squared", "SigmaPool", "EMCD", "Carbon", "NiceHash", "KuCoin", "BTCM", "DigitalShovel"];
const minerCache = new Map();

async function minerOf(hash) {
  if (minerCache.has(hash)) return minerCache.get(hash);
  let tag = "";
  try {
    const coinbaseTxid = await getText(`/block/${hash}/txid/0`);
    const tx = await getJSON(`/tx/${coinbaseTxid}`);
    const hex = tx.vin[0].scriptsig || "";
    const ascii = (hex.match(/../g) || []).map((b) => parseInt(b, 16))
      .map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : " ")).join("");
    const known = POOLS.find((p) => ascii.toLowerCase().includes(p.toLowerCase().replace(" usa", "")));
    tag = known || (ascii.match(/[A-Za-z0-9./ _-]{4,}/g) || []).sort((a, b) => b.length - a.length)[0]?.trim() || "";
  } catch { /* leave blank */ }
  minerCache.set(hash, tag);
  return tag;
}

let lastTip = null, lastBlockTime = null;
async function refreshBlocks() {
  const height = await getJSON("/blocks/tip/height");
  if (height === lastTip) return;
  const isNew = lastTip !== null;
  lastTip = height;
  $("t-height").textContent = fmt.int(height);
  if (isNew) { const t = $("t-height").parentElement; t.classList.remove("flash"); void t.offsetWidth; t.classList.add("flash"); }

  const blocks = (await getJSON("/blocks")).slice(0, 6);
  lastBlockTime = blocks[0].timestamp;
  $("blocks-meta").textContent = "≈ every 10 min";
  const list = $("blocks");
  list.innerHTML = blocks.map((b, i) => `<li class="${isNew && i === 0 ? "new" : ""}" data-hash="${b.id}">
      <span class="h">${fmt.int(b.height)}</span><span class="miner" data-miner>…</span>
      <span class="info">${fmt.int(b.tx_count)} txs · ${(b.size / 1e6).toFixed(2)} MB</span></li>`).join("");
  for (const li of list.children) {
    minerOf(li.dataset.hash).then((m) => { li.querySelector("[data-miner]").textContent = m || "unknown miner"; });
  }
}

const FEE_BANDS = [[1, 2], [2, 3], [3, 5], [5, 10], [10, 20], [20, 50], [50, Infinity]];
async function refreshMempool() {
  const [mp, fees] = await Promise.all([getJSON("/mempool"), getJSON("/fee-estimates")]);
  $("t-mempool").textContent = fmt.int(mp.count);
  $("t-vsize").textContent = `${(mp.vsize / 1e6).toFixed(1)} vMB`;
  $("t-fee").textContent = `${(fees["1"] ?? fees["2"]).toFixed(1)} sat/vB`;
  const bands = FEE_BANDS.map(([lo, hi]) => [
    hi === Infinity ? `${lo}+ sat/vB` : `${lo}–${hi} sat/vB`,
    d3.sum(mp.fee_histogram.filter(([r]) => r >= lo && r < hi), ([, vs]) => vs) / 1e6,
  ]);
  const below = d3.sum(mp.fee_histogram.filter(([r]) => r < 1), ([, vs]) => vs) / 1e6;
  if (below > 0.01) bands.unshift(["< 1 sat/vB", below]);
  bars($("feehist"), bands.reverse(), { accent: true, valueFmt: (v) => `${v.toFixed(2)} vMB` });
}

const seenTx = new Set();
async function refreshTxs() {
  const recent = await getJSON("/mempool/recent");
  const feed = $("txfeed");
  for (const tx of recent.reverse()) {
    if (seenTx.has(tx.txid)) continue;
    seenTx.add(tx.txid);
    const li = document.createElement("li");
    li.className = "new";
    li.innerHTML = `<span class="id" title="${tx.txid}">${tx.txid.slice(0, 16)}…</span>
      <span class="v">${fmt.btc(tx.value)} BTC</span><span class="f">${(tx.fee / tx.vsize).toFixed(1)} sat/vB</span>`;
    feed.prepend(li);
  }
  while (feed.children.length > 14) feed.lastChild.remove();
  if (seenTx.size > 5000) seenTx.clear();
}

function loop(fn, ms) {
  const run = () => fn().catch((e) => console.warn(fn.name, e)).finally(() => setTimeout(run, ms));
  run();
}

setInterval(() => {
  if (lastBlockTime) $("t-age").textContent = fmt.age(Math.max(0, Date.now() / 1000 - lastBlockTime));
}, 1000);

/* ---------- boot ---------- */
d3.json("data/nodes.json").then((n) => { renderNodes(n); return drawMap(n); })
  .catch((e) => { $("map-note").textContent = "Could not load node snapshot: " + e; });
d3.json("data/history.json").then(renderHistory)
  .catch((e) => { $("hist-meta").textContent = "Could not load history: " + e; });
loop(refreshBlocks, POLL.tip);
loop(refreshMempool, POLL.mempool);
loop(refreshTxs, POLL.recent);
