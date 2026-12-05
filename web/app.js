/* Reachable Bitcoin Nodes Map: an explainer driven by live data.
 * Static data:  data/nodes.json (rebuilt hourly by a GitHub Action), data/history.json (decoded block index)
 * Live data:    Blockstream Esplora REST API (CORS-enabled, no key), polled
 * Every sentence that states a number is computed from the data, so it stays true as the data changes.
 */
const API = "https://blockstream.info/api";
const POLL = { recent: 6000, mempool: 15000, tip: 15000 };
const BLOCK_VBYTES = 1_000_000;

const $ = (id) => document.getElementById(id);
const tip = $("tooltip");
const fmt = {
  int: d3.format(","),
  si: (n) => d3.format(".3~s")(n).replace("G", "B"),
  pct: d3.format(".0%"),
  btc: (sats) => (sats / 1e8).toLocaleString(undefined, { maximumFractionDigits: sats >= 1e8 ? 2 : 6 }),
  age: (s) => (s < 60 ? `${Math.floor(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`
                                              : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`),
  mins: (m) => (m < 90 ? `${Math.round(m)} minutes` : `${(m / 60).toFixed(1)} hours`),
};
const set = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };

/* ---------- tooltip + glossary terms ---------- */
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
for (const t of document.querySelectorAll(".term")) {
  t.tabIndex = 0;
  t.addEventListener("mousemove", (e) => showTip(e, t.dataset.def));
  t.addEventListener("mouseleave", hideTip);
  t.addEventListener("focus", () => { const r = t.getBoundingClientRect(); showTip({ clientX: r.left, clientY: r.bottom }, t.dataset.def); });
  t.addEventListener("blur", hideTip);
}

/* ---------- horizontal bar list (single series; values direct-labelled) ---------- */
function bars(el, rows, { accent = false, valueFmt = fmt.int, total } = {}) {
  const max = d3.max(rows, (r) => r[1]) || 1;
  el.innerHTML = "";
  for (const [name, v] of rows) {
    const row = document.createElement("div");
    row.className = "bar" + (accent ? " accent" : "");
    const share = total ? fmt.pct(v / total) : "";
    row.innerHTML = `<span class="name" title="${name}">${name}</span>
      <span class="track"><span class="fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="val">${valueFmt(v)}${total ? `<small> ${share}</small>` : ""}</span>`;
    row.addEventListener("mousemove", (e) => showTip(e, `${name}<br><b>${valueFmt(v)}</b>${total ? ` · ${share} of total` : ""}`));
    row.addEventListener("mouseleave", hideTip);
    el.appendChild(row);
  }
}

/* =====================================================================
 * Chapters 1, 2, 7: nodes snapshot
 * ===================================================================== */
async function drawMap(nodes) {
  const el = $("mapviz");
  const world = await d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json");
  const land = topojson.feature(world, world.objects.countries);
  const W = 960, H = 500;
  const proj = d3.geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: "Sphere" });
  const path = d3.geoPath(proj);

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("preserveAspectRatio", "xMidYMid meet");
  const g = svg.append("g");
  g.append("g").selectAll("path").data(land.features).join("path").attr("class", "land").attr("d", path);

  const pts = nodes.points.map(([lat, lon, n, city, cc, client]) => {
    const [x, y] = proj([lon, lat]);
    return { lat, lon, n, city, cc, client, x, y };
  });
  const r = d3.scaleSqrt().domain([1, d3.max(pts, (p) => p.n)]).range([2.2, 16]);
  const dots = g.append("g").selectAll("circle")
    .data([...pts].sort((a, b) => b.n - a.n)).join("circle").attr("class", "node")
    .attr("cx", (p) => p.x).attr("cy", (p) => p.y).attr("r", (p) => r(p.n))
    .on("mousemove", (e, p) => showTip(e,
      `<b>${fmt.int(p.n)}</b> node${p.n > 1 ? "s" : ""} in ${p.city || "unknown city"}${p.cc ? ", " + p.cc : ""}` +
      `<br><span style="opacity:.75">most run ${p.client}</span>`))
    .on("mouseleave", hideTip);

  // Annotate the biggest clusters, at most one per region, so labels don't collide
  const labelled = [];
  for (const p of pts) {
    if (labelled.length >= 4) break;
    if (labelled.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 70)) continue;
    labelled.push(p);
  }
  const ann = g.append("g").attr("class", "annot");
  labelled.forEach((p, i) => {
    const dx = i % 2 ? 60 : -60, dy = -38 - (i % 2) * 14;
    const tx = p.x + dx, ty = p.y + dy;
    ann.append("line").attr("x1", p.x).attr("y1", p.y).attr("x2", tx).attr("y2", ty + 4);
    ann.append("text").attr("x", tx).attr("y", ty).attr("text-anchor", dx < 0 ? "end" : "start")
      .text(`${p.city || "?"} · ${fmt.int(p.n)}`);
  });

  svg.call(d3.zoom().scaleExtent([1, 12]).on("zoom", ({ transform }) => {
    g.attr("transform", transform);
    dots.attr("r", (p) => r(p.n) / Math.sqrt(transform.k)).attr("stroke-width", 1 / transform.k);
    ann.style("opacity", transform.k > 1.5 ? 0 : 1);
  }));
}

function renderNodes(n) {
  const total = n.total, mapped = n.mapped, hidden = total - mapped;
  const net = n.networks;
  const s = n.services || {};
  set("t-nodes", fmt.int(total));
  const when = new Date(n.snapshot_ts * 1000).toUTCString().slice(5, 22) + " UTC";
  set("hero-what", `<b>What is plotted:</b> the <b>${fmt.int(total)}</b> nodes that accepted an incoming TCP connection from the
    <a href="https://bitnodes.io">Bitnodes</a> crawler and completed the Bitcoin protocol handshake (<code>version</code> /
    <code>verack</code>) in the snapshot of ${when}. The <b>${fmt.int(mapped)}</b> with a public IPv4 or IPv6 address are placed
    at the city an offline IP-geolocation database (DB-IP Lite) gives for that address. The other <b>${fmt.int(hidden)}</b> are
    reachable only through Tor or I2P, which don't expose an IP address, so they're counted but not placed.`);
  set("map-meta", `Snapshot ${new Date(n.snapshot_ts * 1000).toUTCString().slice(5, 22)} UTC · ${fmt.int(mapped)} nodes at ${fmt.int(n.points.length)} places`);

  // ch1: full vs pruned
  bars($("services"), [["All blocks (NODE_NETWORK)", s.full || 0], ["Last 288 blocks (LIMITED)", s.pruned || 0]], { total });
  set("tk-services", `<b>${fmt.int(s.full || 0)}</b> reachable nodes (${fmt.pct((s.full || 0) / total)}) can serve every block from
    block 0, so a new node can download the full chain from any of them. A new node never needs one particular source.`);

  // ch2: map lede + panels
  const anon = (net.tor || 0) + (net.i2p || 0);
  set("map-lede", `<b>${fmt.int(anon)}</b> of the ${fmt.int(total)} reachable nodes (${fmt.pct(anon / total)}) are reachable only at a
    <span class="term" data-def="Tor (.onion) and I2P (.i2p) addresses are derived from a public key and route traffic through relays. They reveal no IP address, so they can't be geolocated.">Tor or I2P address</span>,
    so their location is unknown to anyone, this map included. The map shows the remaining <b>${fmt.int(mapped)}</b> nodes with a
    public IP, grouped into ${fmt.int(n.points.length)} locations. The labelled clusters are the locations with the most nodes.`);
  rebindTerms($("map-lede"));

  const netNames = { tor: "Tor (.onion)", i2p: "I2P (.i2p)", ipv4: "IPv4", ipv6: "IPv6", other: "Other" };
  bars($("networks"), Object.entries(net).map(([k, v]) => [netNames[k] || k, v]), { total });
  set("tk-networks", `A node on Tor or I2P can't be linked to an IP address. So an observer can't connect it to the operator's ISP
    account or physical location, and can't see which IP a transaction first came from.`);

  bars($("countries"), n.countries.slice(0, 8), { accent: true, total: mapped });
  const [c1, c2] = n.countries;
  set("tk-countries", `<b>${c1[0]}</b> and <b>${c2[0]}</b> account for <b>${fmt.pct((c1[1] + c2[1]) / mapped)}</b> of nodes with a
    public IP. Tor and I2P nodes are excluded, so the true country split of all reachable nodes is unknown.`);

  bars($("orgs"), n.orgs.slice(0, 8), { total: mapped });
  const top3 = d3.sum(n.orgs.slice(0, 3), (o) => o[1]);
  set("tk-orgs", `Grouped by the
    <span class="term" data-def="Autonomous System: a block of IP addresses announced to the internet by one operator, such as a hosting company or ISP.">autonomous system (AS)</span>
    that announces each IP. The top three operators hold <b>${fmt.pct(top3 / mapped)}</b> of nodes with a public IP, and
    <b>${n.orgs[0][0]}</b> alone holds ${fmt.int(n.orgs[0][1])}. Hosting companies (Hetzner, OVH, Amazon) mean rented servers.
    Consumer ISPs (Comcast, Verizon, Charter) mean nodes on home connections that are reachable.`);

  // ch7: software
  bars($("clients"), n.clients.slice(0, 8), { total });
  const latest = n.clients.find(([c]) => c.startsWith("Bitcoin Core"));
  const knots = n.clients.find(([c]) => c === "Bitcoin Knots");
  set("tk-clients", `The most common major version, <b>${latest[0]}</b>, runs on <b>${fmt.pct(latest[1] / total)}</b> of reachable nodes.
    ${knots ? `<b>Bitcoin Knots</b> (${fmt.pct(knots[1] / total)}) is a fork of Bitcoin Core with stricter default relay policy,
    meaning it refuses to relay some transactions that Core relays. Relay policy is local to each node; consensus rules decide
    which blocks are valid, and these clients enforce the same consensus rules.` : ""}`);
}

function rebindTerms(root) {
  for (const t of root.querySelectorAll(".term")) {
    t.tabIndex = 0;
    t.addEventListener("mousemove", (e) => showTip(e, t.dataset.def));
    t.addEventListener("mouseleave", hideTip);
  }
}

/* =====================================================================
 * Chapter 3: gossip simulation (clearly labelled as a simulation)
 * ===================================================================== */
function makeSim() {
  const el = $("sim");
  const W = 900, H = 340, N = 42;
  const rand = d3.randomLcg(7);
  const nodes = [];
  while (nodes.length < N) {                       // spread nodes out (rejection sampling)
    const p = { x: 30 + rand() * (W - 60), y: 25 + rand() * (H - 50) };
    if (nodes.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 58)) nodes.push(p);
  }
  nodes.forEach((p, i) => (p.id = i));
  const you = nodes.reduce((a, b) => (Math.hypot(b.x - W * 0.78, b.y - H / 2) < Math.hypot(a.x - W * 0.78, a.y - H / 2) ? b : a));
  const edgeSet = new Set(), edges = [];
  const link = (a, b) => {
    const k = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
    if (a === b || edgeSet.has(k)) return;
    edgeSet.add(k); edges.push({ a, b, len: Math.hypot(a.x - b.x, a.y - b.y) });
  };
  for (const p of nodes) {                         // 3 nearest neighbours + 1 long-range peer
    [...nodes].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))
      .slice(1, 4).forEach((q) => link(p, q));
    link(p, nodes[Math.floor(rand() * N)]);
  }
  const nbrs = new Map(nodes.map((p) => [p, []]));
  for (const e of edges) { nbrs.get(e.a).push(e); nbrs.get(e.b).push(e); }

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  const eSel = svg.append("g").selectAll("line").data(edges).join("line").attr("class", "edge")
    .attr("x1", (e) => e.a.x).attr("y1", (e) => e.a.y).attr("x2", (e) => e.b.x).attr("y2", (e) => e.b.y);
  const packets = svg.append("g");
  const nSel = svg.append("g").selectAll("circle").data(nodes).join("circle")
    .attr("class", (p) => "simnode" + (p === you ? " you" : "")).attr("cx", (p) => p.x).attr("cy", (p) => p.y)
    .attr("r", (p) => (p === you ? 9 : 6));
  svg.append("text").attr("class", "simlabel").attr("x", you.x).attr("y", you.y - 16).attr("text-anchor", "middle").text("observed node");
  const wallet = svg.append("g").style("opacity", 0);
  wallet.append("circle").attr("class", "wallet").attr("r", 7);
  wallet.append("text").attr("class", "simlabel").attr("y", -14).attr("text-anchor", "middle").text("origin");

  let running = false;
  return function broadcast() {
    if (running) return;
    running = true;
    const SLOW = 6;                                 // animation runs 6x slower than "real" relay times
    const far = nodes.filter((p) => Math.hypot(p.x - you.x, p.y - you.y) > W * 0.4);
    const origin = far[Math.floor(Math.random() * far.length)];

    // Arrival times: Dijkstra with per-link delay = latency (by distance) + random relay delay
    const delay = new Map(edges.map((e) => [e, 0.02 + e.len / 2500 + Math.random() * 0.45]));
    const t = new Map(nodes.map((p) => [p, Infinity])), from = new Map(), done = new Set();
    t.set(origin, 0);
    while (done.size < N) {
      let u = null;
      for (const p of nodes) if (!done.has(p) && (u === null || t.get(p) < t.get(u))) u = p;
      done.add(u);
      for (const e of nbrs.get(u)) {
        const v = e.a === u ? e.b : e.a, nt = t.get(u) + delay.get(e);
        if (nt < t.get(v)) { t.set(v, nt); from.set(v, u); }
      }
    }
    let hops = 0; for (let p = you; p !== origin; p = from.get(p)) hops++;
    const deliverer = from.get(you);

    nSel.classed("got", false).classed("first", false);
    eSel.classed("hot", false);
    packets.selectAll("*").remove();
    wallet.attr("transform", `translate(${origin.x - 26},${origin.y - 22})`).style("opacity", 1);
    set("sim-out", "Propagating: each node validates the transaction, then announces it to its other peers.");

    for (const p of nodes) {
      if (p === origin) continue;
      const u = from.get(p), e = nbrs.get(p).find((e) => e.a === u || e.b === u);
      const start = t.get(u) * 1000 * SLOW, dur = delay.get(e) * 1000 * SLOW;
      packets.append("circle").attr("class", "packet").attr("r", 3.5).attr("cx", u.x).attr("cy", u.y).style("opacity", 0)
        .transition().delay(start).duration(0).style("opacity", 1)
        .transition().duration(dur).ease(d3.easeLinear).attr("cx", p.x).attr("cy", p.y)
        .on("end", function () {
          d3.select(this).remove();
          nSel.filter((q) => q === p).classed("got", true);
          eSel.filter((x) => x === e).classed("hot", true);
          if (p === you) {
            nSel.filter((q) => q === deliverer).classed("first", true);
            set("sim-out", `<b>The observed node received it after ${t.get(you).toFixed(2)} s</b> (simulated), on the connection to
              the peer now outlined with a dashed ring. The origin was <b>${hops} hops</b> away, but nothing in the data received
              says so. The only origin information available is that one connection.`);
          }
        });
    }
    nSel.filter((p) => p === origin).classed("got", true);
    setTimeout(() => { running = false; }, d3.max(nodes, (p) => t.get(p)) * 1000 * SLOW + 300);
  };
}

/* =====================================================================
 * Chapter 6: history charts
 * ===================================================================== */
function lineChart(el, dates, values, { log = false, valueFmt = fmt.si, events = [], refLine } = {}) {
  const box = el.getBoundingClientRect();
  const W = Math.max(300, box.width), H = box.height, m = { t: 18, r: 8, b: 22, l: 44 };
  const data = dates.map((d, i) => ({ d, v: values[i] })).filter((p) => p.v > 0 || !log);
  const x = d3.scaleUtc().domain(d3.extent(data, (p) => p.d)).range([m.l, W - m.r]);
  const y = (log ? d3.scaleLog() : d3.scaleLinear())
    .domain(log ? d3.extent(data, (p) => p.v) : [0, d3.max(data, (p) => p.v)]).nice().range([H - m.b, m.t]);

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(W / 90).tickSizeOuter(0));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickFormat((v) => (log && !Number.isInteger(Math.log10(v)) ? "" : fmt.si(v))).tickSize(0))
    .call((g) => g.select(".domain").remove());
  if (refLine) svg.append("line").attr("class", "ref").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(refLine)).attr("y2", y(refLine));
  for (const ev of events) {
    const ex = x(ev.date), g = svg.append("g").attr("class", "event");
    g.append("line").attr("x1", ex).attr("x2", ex).attr("y1", m.t - 6).attr("y2", H - m.b);
    g.append("text").attr("x", ex + 3).attr("y", m.t - 8).text(ev.short);
  }
  svg.append("path").datum(data).attr("class", "line").attr("d", d3.line().x((p) => x(p.d)).y((p) => y(p.v)));

  const cross = svg.append("line").attr("class", "cross").attr("y1", m.t).attr("y2", H - m.b).style("opacity", 0);
  const dot = svg.append("circle").attr("class", "marker").attr("r", 4).style("opacity", 0);
  const bisect = d3.bisector((p) => p.d).center;
  svg.append("rect").attr("x", m.l).attr("width", W - m.l - m.r).attr("height", H).attr("fill", "transparent")
    .on("mousemove", (e) => {
      const p = data[bisect(data, x.invert(d3.pointer(e)[0]))];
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
  const events = h.events.filter((e) => short[e.label]).map((e) => ({ date: new Date(e.day + "T00:00:00Z"), short: short[e.label] }));
  set("hist-lede", `Source: <code>blocks/index</code>, the LevelDB database in which Bitcoin Core stores one record per block header.
    It holds height, timestamp, target, nonce and transaction count. Pruning deletes block files but keeps these records, so my
    pruned node still had all <b>${fmt.int(h.tip.height + 1)}</b> of them (blocks 0 to ${fmt.int(h.tip.height)}). Adding up the
    transaction counts gives <b>${fmt.int(h.total_tx)}</b>, the same total Bitcoin Core wrote to its log. The decoder is in the repository.`);

  // takeaways
  const avg = (arr, from, to) => d3.mean(arr.slice(from, to).filter((v) => v > 0));
  const n = h.days.length;
  const i2016 = h.days.findIndex((d) => d >= "2016-01-01");
  const hashNow = avg(h.hashrate, n - 30, n), hash2016 = avg(h.hashrate, i2016, i2016 + 30);
  set("tk-hash", `30-day average: about <b>${d3.format(".3~g")(hashNow * 1e-18)} EH/s</b>, roughly <b>${fmt.int(Math.round(hashNow / hash2016))}×</b>
    the January 2016 average. Replacing confirmed blocks requires building a competing chain with more cumulative work than this
    one, which means sustaining more hashrate than all other miners combined.`);
  const txNow = avg(h.tx, n - 30, n), peakI = d3.maxIndex(h.tx);
  set("tk-tx", `30-day average: <b>${fmt.int(Math.round(txNow))}</b> transactions per day. Highest single UTC day:
    <b>${h.days[peakI]}</b>, ${fmt.int(h.tx[peakI])} transactions. Transactions per day is bounded by ~144 blocks × the
    4,000,000 weight-unit limit, so when demand exceeds that, fee rates rise (section 4).`);

  const draw = () => {
    for (const id of ["c-tx", "c-hash", "c-blocks"]) $(id).innerHTML = "";
    lineChart($("c-hash"), dates, h.hashrate.map((v) => v / 1e18), { log: true, events, valueFmt: (v) => `${d3.format(".3~g")(v)} EH/s` });
    lineChart($("c-blocks"), dates, h.blocks, { refLine: 144, valueFmt: (v) => `${v} blocks` });
    lineChart($("c-tx"), dates, h.tx, { events, valueFmt: (v) => `${fmt.int(v)} txs` });
  };
  draw();
  let tmr; addEventListener("resize", () => { clearTimeout(tmr); tmr = setTimeout(draw, 200); });

  const years = d3.rollups(h.days.map((d, i) => i), (idx) => ({
    blocks: d3.sum(idx, (i) => h.blocks[i]), tx: d3.sum(idx, (i) => h.tx[i]), diff: h.difficulty[idx[idx.length - 1]],
  }), (i) => h.days[i].slice(0, 4));
  set("hist-table", `<table><thead><tr><th>Year</th><th>Blocks</th><th>Transactions</th><th>Difficulty (year end)</th></tr></thead><tbody>${
    years.map(([y, r]) => `<tr><td>${y}</td><td>${fmt.int(r.blocks)}</td><td>${fmt.int(r.tx)}</td><td>${d3.format(".3~s")(r.diff)}</td></tr>`).join("")
  }</tbody></table>`);
}

/* =====================================================================
 * Chapters 3, 4, 5: live data
 * ===================================================================== */
const getJSON = (p) => fetch(API + p).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
const getText = (p) => fetch(API + p).then((r) => r.text());

const POOLS = ["Foundry USA", "AntPool", "ViaBTC", "F2Pool", "Binance", "MARA", "SpiderPool", "Luxor", "SecPool",
  "Braiins", "SBI Crypto", "OCEAN", "Poolin", "BTC.com", "Ultimus", "Titan", "WhitePool", "Mining Squared",
  "SigmaPool", "EMCD", "Carbon", "NiceHash", "KuCoin", "BTCM", "DigitalShovel"];
const minerCache = new Map();
async function minerOf(hash) {
  if (minerCache.has(hash)) return minerCache.get(hash);
  let tag = "";
  try {
    const tx = await getJSON(`/tx/${await getText(`/block/${hash}/txid/0`)}`);
    const ascii = ((tx.vin[0].scriptsig || "").match(/../g) || []).map((b) => parseInt(b, 16))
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
  set("t-height", fmt.int(height));
  if (isNew) { const t = $("t-height").parentElement; t.classList.remove("flash"); void t.offsetWidth; t.classList.add("flash"); }
  const blocks = (await getJSON("/blocks")).slice(0, 6);
  lastBlockTime = blocks[0].timestamp;
  const list = $("blocklist");
  list.innerHTML = blocks.map((b, i) => `<li class="${isNew && i === 0 ? "new" : ""}" data-hash="${b.id}">
      <span class="h">#${fmt.int(b.height)}</span><span class="miner" data-miner>…</span>
      <span class="info">${fmt.int(b.tx_count)} txs · ${(b.size / 1e6).toFixed(2)} MB</span></li>`).join("");
  for (const li of list.children) minerOf(li.dataset.hash).then((m) => { li.querySelector("[data-miner]").textContent = m || "unknown miner"; });
}

function tickAge() {
  if (!lastBlockTime) return;
  const s = Math.max(0, Date.now() / 1000 - lastBlockTime), m = s / 60;
  set("t-age", fmt.age(s));
  set("b-age", `${fmt.age(s)} <small>since block #${fmt.int(lastTip)}</small>`);
  const pLonger = Math.exp(-m / 10);  // block arrivals ≈ Poisson process, mean 10 min
  set("tk-age", `P(an interval lasts at least this long) = e<sup>−${m.toFixed(1)}/10</sup> = <b>${d3.format(".0%")(pLonger)}</b>.
    Expected time from now to the next block: still ~10 minutes, whatever has already elapsed.`);
}

const FEE_BANDS = [[0, 1], [1, 2], [2, 3], [3, 5], [5, 10], [10, 20], [20, 50], [50, Infinity]];
async function refreshMempool() {
  const [mp, fees] = await Promise.all([getJSON("/mempool"), getJSON("/fee-estimates")]);
  set("t-mempool", fmt.int(mp.count));
  const bands = FEE_BANDS.map(([lo, hi]) => [
    lo === 0 ? "under 1 sat/vB" : hi === Infinity ? `${lo}+ sat/vB` : `${lo}–${hi} sat/vB`,
    d3.sum(mp.fee_histogram.filter(([r]) => r >= lo && r < hi), ([, vs]) => vs) / 1e6,
  ]).reverse();
  bars($("feehist"), bands, { accent: true, valueFmt: (v) => `${v.toFixed(2)} vMB` });

  // Projected cutoff: fill one block from the highest bids down (fee_histogram is sorted high → low)
  let acc = 0, cutoff = null;
  for (const [rate, vs] of mp.fee_histogram) { acc += vs; if (acc >= BLOCK_VBYTES) { cutoff = rate; break; } }
  const blocksOfBacklog = mp.vsize / BLOCK_VBYTES;
  const est = fees["1"] ?? fees["2"];
  const under1 = d3.sum(mp.fee_histogram.filter(([r]) => r < 1), ([, vs]) => vs);
  set("f-vsize", `${(mp.vsize / 1e6).toFixed(1)} vMB · ${fmt.int(mp.count)} txs`);
  set("f-backlog", `${blocksOfBacklog.toFixed(1)} blocks ≈ ${fmt.mins(blocksOfBacklog * 10)}`);
  set("f-cutoff", cutoff === null ? "everything fits" : `${cutoff.toFixed(1)} sat/vB`);
  set("f-estimate", `${est.toFixed(1)} sat/vB`);

  const parts = [];
  if (under1 / mp.vsize > 0.5)
    parts.push(`<b>${fmt.pct(under1 / mp.vsize)}</b> of unconfirmed volume pays below 1 sat/vB. Those transactions are confirmed
      only when higher-fee demand stays under one block's capacity long enough for miners to reach them.`);
  if (cutoff !== null && est > cutoff * 1.5)
    parts.push(`The current mempool puts the next-block minimum at <b>${cutoff.toFixed(1)} sat/vB</b>, but Blockstream's estimate is
      <b>${est.toFixed(1)} sat/vB</b>. The gap is expected: the estimate is computed from fee rates confirmed in recent blocks,
      not from this snapshot, and transactions arriving before the next block is found will compete for the same space.`);
  else if (cutoff !== null)
    parts.push(`From the current mempool, the next block's minimum fee rate is about <b>${cutoff.toFixed(1)} sat/vB</b>.`);
  if (!parts.length) parts.push("All unconfirmed transactions fit within one block (1,000,000 vB), so any transaction meeting nodes' minimum relay fee would be included.");
  set("tk-mempool", parts.join(" "));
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
    li.innerHTML = `<span class="id" title="${tx.txid}">${tx.txid.slice(0, 18)}…</span>
      <span class="v">${fmt.btc(tx.value)} BTC</span><span class="f">${(tx.fee / tx.vsize).toFixed(1)} sat/vB</span>`;
    feed.prepend(li);
  }
  while (feed.children.length > 10) feed.lastChild.remove();
  if (seenTx.size > 5000) seenTx.clear();
}

function loop(fn, ms) {
  const run = () => fn().catch((e) => console.warn(fn.name, e)).finally(() => setTimeout(run, ms));
  run();
}

/* ---------- boot ---------- */
d3.json("data/nodes.json").then((n) => { renderNodes(n); return drawMap(n); })
  .catch((e) => set("map-lede", "Could not load the node snapshot: " + e));
d3.json("data/history.json").then(renderHistory)
  .catch((e) => set("hist-lede", "Could not load history: " + e));
const broadcast = makeSim();
$("sim-go").addEventListener("click", broadcast);
loop(refreshBlocks, POLL.tip);
loop(refreshMempool, POLL.mempool);
loop(refreshTxs, POLL.recent);
setInterval(tickAge, 1000);
