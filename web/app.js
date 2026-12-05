/* Reachable Bitcoin Nodes Map
 * data/nodes.json       Bitnodes snapshot, geolocated (rebuilt hourly by a GitHub Action)
 * data/chainstate.json  UTXO set summary from my node's chainstate (scripts/build_chainstate.py)
 */
const $ = (id) => document.getElementById(id);
const tip = $("tooltip");
const fmt = { int: d3.format(","), pct: (v) => (v < 0.01 && v > 0 ? "<1%" : d3.format(".0%")(v)), pct1: d3.format(".1%") };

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

/* ---------- update line ---------- */
const upd = { snap: null, cs: "Chainstate: fixed snapshot at block 978,770 (4 Dec 2026)" };
function renderUpdated() {
  const el = $("updated");
  if (!upd.snap) return;
  const mins = Math.max(0, Math.round((Date.now() / 1000 - upd.snap) / 60));
  const ago = mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
  const hhmm = new Date(upd.snap * 1000).toISOString().slice(11, 16);
  const late = mins > 120;
  el.classList.toggle("late", late);
  el.innerHTML = `<span class="live" aria-hidden="true"></span>` +
    (late ? `<span>⚠ Nodes: update delayed · last snapshot ${hhmm} UTC (${ago})</span>`
          : `<span>Nodes: updated every hour · snapshot ${hhmm} UTC (${ago})</span>`) +
    `<span>·</span><span>${upd.cs}</span>`;
}
setInterval(renderUpdated, 30000);

/* ---------- 1. map with combined bubbles ---------- */
async function drawMap(nodes) {
  const el = $("mapviz");
  const world = await d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json");
  const land = topojson.feature(world, world.objects.countries);
  const W = 960, H = 500, CELL = 44;               // combine points within ~44 screen px
  const proj = d3.geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: "Sphere" });
  const pts = nodes.points.map(([lat, lon, n, city, cc]) => { const [x, y] = proj([lon, lat]); return { x, y, n, city, cc }; });
  const maxN = d3.sum(pts, (p) => p.n);
  const r = d3.scaleSqrt().domain([1, maxN / 6]).range([5, 34]).clamp(true);

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("preserveAspectRatio", "xMidYMid meet");
  const g = svg.append("g");
  g.append("g").selectAll("path").data(land.features).join("path").attr("class", "land").attr("d", d3.geoPath(proj));
  const layer = g.append("g");
  let k = 1;

  function cluster() {
    const size = CELL / k, cells = new Map();
    for (const p of pts) {
      const key = `${Math.floor(p.x / size)},${Math.floor(p.y / size)}`;
      const c = cells.get(key) || { n: 0, sx: 0, sy: 0, places: [] };
      c.n += p.n; c.sx += p.x * p.n; c.sy += p.y * p.n; c.places.push(p);
      cells.set(key, c);
    }
    const data = [...cells.values()].map((c) => ({
      x: c.sx / c.n, y: c.sy / c.n, n: c.n,
      places: c.places.sort((a, b) => b.n - a.n),
    })).sort((a, b) => b.n - a.n);

    const bub = layer.selectAll("g.bub").data(data, (d) => `${d.x.toFixed(1)},${d.y.toFixed(1)},${d.n}`)
      .join((enter) => {
        const e = enter.append("g").attr("class", "bub");
        e.append("circle");
        e.append("text").attr("dy", "0.35em");
        return e;
      });
    bub.attr("transform", (d) => `translate(${d.x},${d.y})`)
      .on("mousemove", (e, d) => showTip(e, `<b>${fmt.int(d.n)}</b> node${d.n > 1 ? "s" : ""}<br>` +
        d.places.slice(0, 4).map((p) => `${p.city || "Unknown"}${p.cc ? ", " + p.cc : ""}: ${fmt.int(p.n)}`).join("<br>") +
        (d.places.length > 4 ? `<br>+${d.places.length - 4} more places` : "")))
      .on("mouseleave", hideTip)
      .on("click", (e, d) => svg.transition().duration(600).call(zoom.transform,
        d3.zoomIdentity.translate(W / 2, H / 2).scale(Math.min(k * 3, 24)).translate(-d.x, -d.y)));
    bub.select("circle").attr("r", (d) => r(d.n) / k).attr("stroke-width", 1.5 / k);
    bub.select("text").text((d) => (r(d.n) >= 9 ? fmt.int(d.n) : "")).attr("font-size", 11 / k);
  }

  const zoom = d3.zoom().scaleExtent([1, 24]).on("zoom", ({ transform }) => {
    g.attr("transform", transform);
    if (Math.abs(transform.k - k) / k > 0.15) { k = transform.k; cluster(); }
  }).on("end", ({ transform }) => { k = transform.k; cluster(); });
  svg.call(zoom);
  cluster();
}

function renderNodes(n) {
  $("t-nodes").textContent = fmt.int(n.total);
  upd.snap = n.snapshot_ts; renderUpdated();
  $("toplocs").innerHTML = n.points.slice(0, 10).map(([, , c, city, cc]) =>
    `<li><span>${city || "Unknown"}${cc ? `, ${cc}` : ""}</span><b>${fmt.int(c)}</b></li>`).join("");

  // 2. networks
  const names = { tor: "Tor (.onion)", i2p: "I2P (.i2p)", ipv4: "IPv4", ipv6: "IPv6", other: "Other" };
  const rows = Object.entries(n.networks).sort((a, b) => b[1] - a[1]);
  const max = rows[0][1];
  $("networks").innerHTML = rows.map(([k, v]) => `<div class="bar">
      <span class="name">${names[k] || k}</span>
      <span class="track"><span class="fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="val">${fmt.int(v)} <small>${fmt.pct(v / n.total)}</small></span></div>`).join("");
}

/* ---------- 3. gossip simulation ---------- */
function makeSim() {
  const el = $("sim");
  const W = 900, H = 320, N = 42;
  const rand = d3.randomLcg(7);
  const nodes = [];
  while (nodes.length < N) {
    const p = { x: 30 + rand() * (W - 60), y: 25 + rand() * (H - 50) };
    if (nodes.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 56)) nodes.push(p);
  }
  nodes.forEach((p, i) => (p.id = i));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const you = nodes.reduce((a, b) => (dist(b, { x: W * 0.8, y: H / 2 }) < dist(a, { x: W * 0.8, y: H / 2 }) ? b : a));
  const seen = new Set(), edges = [];
  const link = (a, b) => {
    const key = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
    if (a !== b && !seen.has(key)) { seen.add(key); edges.push({ a, b, len: dist(a, b) }); }
  };
  for (const p of nodes) {
    [...nodes].sort((a, b) => dist(a, p) - dist(b, p)).slice(1, 4).forEach((q) => link(p, q));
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
  const originLbl = svg.append("text").attr("class", "simlabel").attr("text-anchor", "middle").style("opacity", 0).text("origin");

  let running = false;
  return function broadcast() {
    if (running) return;
    running = true;
    const SLOW = 6;
    const far = nodes.filter((p) => dist(p, you) > W * 0.4);
    const origin = far[Math.floor(Math.random() * far.length)];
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
    const via = from.get(you);

    nSel.classed("got", false).classed("first", false);
    eSel.classed("hot", false);
    packets.selectAll("*").remove();
    originLbl.attr("x", origin.x).attr("y", origin.y - 14).style("opacity", 1);
    $("sim-out").textContent = "Propagating…";

    for (const p of nodes) {
      if (p === origin) continue;
      const u = from.get(p), e = nbrs.get(p).find((x) => x.a === u || x.b === u);
      packets.append("circle").attr("class", "packet").attr("r", 3.5).attr("cx", u.x).attr("cy", u.y).style("opacity", 0)
        .transition().delay(t.get(u) * 1000 * SLOW).duration(0).style("opacity", 1)
        .transition().duration(delay.get(e) * 1000 * SLOW).ease(d3.easeLinear).attr("cx", p.x).attr("cy", p.y)
        .on("end", function () {
          d3.select(this).remove();
          nSel.filter((q) => q === p).classed("got", true);
          eSel.filter((x) => x === e).classed("hot", true);
          if (p === you) {
            nSel.filter((q) => q === via).classed("first", true);
            $("sim-out").textContent = `Received after ${t.get(you).toFixed(2)} s via the dashed-ring peer. The origin was ${hops} hops away.`;
          }
        });
    }
    nSel.filter((p) => p === origin).classed("got", true);
    setTimeout(() => { running = false; }, d3.max(nodes, (p) => t.get(p)) * 1000 * SLOW + 300);
  };
}

/* ---------- 4. chainstate ---------- */
function pairs(el, rows) {   // rows: [label, shareOutputs, shareBtc, tooltipHtml]
  el.innerHTML = "";
  for (const [label, a, b, html] of rows) {
    const row = document.createElement("div");
    row.className = "pair";
    row.innerHTML = `<span class="name" title="${label}">${label}</span>
      <span class="tracks">
        <span class="t"><span class="fill s1" style="width:${a * 100}%"></span><span class="v">${fmt.pct(a)}</span></span>
        <span class="t"><span class="fill s2" style="width:${b * 100}%"></span><span class="v">${fmt.pct(b)}</span></span>
      </span>`;
    row.addEventListener("mousemove", (e) => showTip(e, html));
    row.addEventListener("mouseleave", hideTip);
    el.appendChild(row);
  }
}

function columns(el, data) {   // data: [{year, n, btc}]
  el.innerHTML = "";
  const box = el.getBoundingClientRect();
  const W = Math.max(320, box.width), H = box.height, m = { t: 10, r: 6, b: 22, l: 44 };
  const x = d3.scaleBand().domain(data.map((d) => d.year)).range([m.l, W - m.r]).padding(0.18);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.n)]).nice().range([H - m.b, m.t]);
  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).tickValues(x.domain().filter((yr) => W > 700 || yr % 2 === 1)).tickSizeOuter(0));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".2~s")).tickSize(0)).call((g) => g.select(".domain").remove());
  const bw = x.bandwidth();
  svg.append("g").selectAll("path").data(data).join("path").attr("class", "col")
    .attr("d", (d) => {     // 4px rounded top, square base
      const x0 = x(d.year), y0 = y(d.n), h = y(0) - y0, rr = Math.min(4, bw / 2, h);
      return `M${x0},${y(0)}V${y0 + rr}Q${x0},${y0} ${x0 + rr},${y0}H${x0 + bw - rr}Q${x0 + bw},${y0} ${x0 + bw},${y0 + rr}V${y(0)}Z`;
    })
    .on("mousemove", (e, d) => showTip(e, `<b>${d.year}</b><br>${fmt.int(d.n)} unspent outputs<br>${fmt.int(Math.round(d.btc))} BTC`))
    .on("mouseleave", hideTip);
}

function renderChainstate(c) {
  $("t-utxos").textContent = fmt.int(c.utxos);
  if (c.tip_time) {
    const d = new Date(c.tip_time * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    upd.cs = `Chainstate: fixed snapshot at block ${fmt.int(c.tip_height)} (${d})`; renderUpdated();
  }
  $("t-btc").textContent = fmt.int(Math.round(c.btc));
  $("cs-lead").textContent = `Every unspent output at block ${fmt.int(c.tip_height)}: ${fmt.int(c.utxos)} outputs, ${fmt.int(Math.round(c.btc))} BTC.`;

  pairs($("cs-type"), c.by_type.map((r) => [
    (c.type_labels[r.type] || r.type), r.n / c.utxos, r.btc / c.btc,
    `<b>${c.type_labels[r.type] || r.type}</b><br>${fmt.int(r.n)} outputs (${fmt.pct1(r.n / c.utxos)})<br>${fmt.int(Math.round(r.btc))} BTC (${fmt.pct1(r.btc / c.btc)})`,
  ]));
  pairs($("cs-size"), c.by_amount.map((r) => [
    r.label, r.n / c.utxos, r.btc / c.btc,
    `<b>${r.label}</b><br>${fmt.int(r.n)} outputs (${fmt.pct1(r.n / c.utxos)})<br>${fmt.int(Math.round(r.btc))} BTC (${fmt.pct1(r.btc / c.btc)})`,
  ]));

  const years = d3.rollups(c.by_year_type, (v) => ({ n: d3.sum(v, (d) => d.n), btc: d3.sum(v, (d) => d.btc) }), (d) => d.year)
    .map(([year, v]) => ({ year, ...v })).sort((a, b) => a.year - b.year);
  const draw = () => columns($("cs-year"), years);
  draw();
  let tm; addEventListener("resize", () => { clearTimeout(tm); tm = setTimeout(draw, 200); });
}

/* ---------- boot ---------- */
d3.json("data/nodes.json").then((n) => { renderNodes(n); return drawMap(n); }).catch((e) => console.error(e));
d3.json("data/chainstate.json").then(renderChainstate).catch((e) => console.error(e));
$("sim-go").addEventListener("click", makeSim());
