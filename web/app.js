/* Bitcoin P2P Topology & UTXO Set
 * data/nodes.json       Bitnodes snapshot, geolocated (rebuilt hourly by a GitHub Action)
 * data/chainstate.json  UTXO set summary from a Bitcoin Core chainstate (scripts/build_chainstate.py)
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
const upd = { snap: null, cs: "Chainstate: fixed snapshot through block 978,769 (4 Dec 2026)" };
function renderUpdated() {
  const el = $("updated");
  if (!upd.snap) return;
  const mins = Math.max(0, Math.round((Date.now() / 1000 - upd.snap) / 60));
  const ago = mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
  const hhmm = new Date(upd.snap * 1000).toISOString().slice(11, 16);
  const late = mins > 120;
  el.classList.toggle("late", late);
  el.innerHTML = `<span class="live" aria-hidden="true"></span>` +
    (late ? `<span>⚠ Nodes: update delayed · <span class="nw">last snapshot ${hhmm} UTC (${ago})</span></span>`
          : `<span>Nodes: updated every hour · <span class="nw">snapshot ${hhmm} UTC (${ago})</span></span>`) +
    `<span>·</span><span>${upd.cs.replace(/(through block .*)$/, '<span class="nw">$1</span>')}</span>`;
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
  const narrow = () => el.clientWidth < 600;
  const r = d3.scaleSqrt().domain([1, maxN / 6]).range([5, 34]).clamp(true);
  const rS = (n) => (narrow() ? 4 + (r(n) - 5) * 0.55 : r(n));   // screen-px radius; smaller range on phones
  const px = () => el.clientWidth / W;                           // screen px per map unit

  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("preserveAspectRatio", "xMidYMid meet");
  const g = svg.append("g");
  g.append("g").selectAll("path").data(land.features).join("path").attr("class", "land").attr("d", d3.geoPath(proj));
  const layer = g.append("g");
  let k = 1;

  function cluster() {
    const s = px(), size = (narrow() ? 30 : CELL) / (k * s), cells = new Map();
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
    bub.select("circle").attr("r", (d) => rS(d.n) / (k * s)).attr("stroke-width", 1.5 / (k * s));
    bub.select("text").text((d) => (rS(d.n) >= 9 ? fmt.int(d.n) : "")).attr("font-size", (narrow() ? 10 : 11) / (k * s));
  }

  // touch: one finger scrolls the page, two fingers pinch/pan the map; tap a bubble to zoom in
  const zoom = d3.zoom().scaleExtent([1, 24])
    .filter((e) => (e.type.startsWith("touch") ? e.touches.length > 1 : (!e.ctrlKey || e.type === "wheel") && !e.button))
    .on("zoom", ({ transform }) => {
    g.attr("transform", transform);
    if (Math.abs(transform.k - k) / k > 0.15) { k = transform.k; cluster(); }
  }).on("end", ({ transform }) => { k = transform.k; cluster(); });
  svg.call(zoom).style("touch-action", "pan-y pinch-zoom");
  cluster();
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(cluster, 200); });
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

/* ---------- 3. gossip protocol simulation (event-driven) ----------
 * One run is pre-computed as a list of timed messages, then played back by time.
 * Model (simplified Bitcoin Core behaviour):
 *  - a node that has the tx announces its txid (inv) to every peer not known to have it,
 *    each after a random delay (exponential, mean 2 s, like Core's outbound trickle) or 0 if delays are off
 *  - a node receiving an inv it hasn't seen or requested replies getdata; the sender replies tx
 *  - duplicate invs (tx already held or already requested) are ignored
 *  - a peer that announced the tx, or sent it, is remembered and never announced to
 */
function initGossip() {
  const NARROW = document.getElementById("sim").clientWidth < 560;   // phones: portrait network
  const W = NARROW ? 420 : 900, H = NARROW ? 540 : 360, GAP = NARROW ? 50 : 58;
  const N = 42, MEAN_DELAY = 2.0, VALIDATE = 0.01, TX_EXTRA = 0.02, REAL_RUN_S = 14;
  const rand = d3.randomLcg(7);
  const nodes = [];
  while (nodes.length < N) {
    const p = { x: 30 + rand() * (W - 60), y: 28 + rand() * (H - 56) };
    if (nodes.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > GAP)) nodes.push(p);
  }
  nodes.forEach((p, i) => (p.id = i + 1));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const you = nodes.reduce((a, b) => (dist(b, { x: W * 0.8, y: H / 2 }) < dist(a, { x: W * 0.8, y: H / 2 }) ? b : a));
  const seen = new Set(), edges = [];
  const link = (a, b) => {
    const k = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
    if (a !== b && !seen.has(k)) { seen.add(k); edges.push({ a, b, k, lat: 0.03 + dist(a, b) / 3000 }); }
  };
  for (const p of nodes) {
    [...nodes].sort((a, b) => dist(a, p) - dist(b, p)).slice(1, 4).forEach((q) => link(p, q));
    link(p, nodes[Math.floor(rand() * N)]);
  }
  const peers = new Map(nodes.map((p) => [p, []]));
  for (const e of edges) { peers.get(e.a).push({ peer: e.b, e }); peers.get(e.b).push({ peer: e.a, e }); }
  const edgeOf = (a, b) => peers.get(a).find((x) => x.peer === b).e;

  /* ---- discrete-event simulation of one broadcast ---- */
  function simulate(origin, delaysOn) {
    const q = [];                                   // events sorted by time
    const push = (ev) => { let i = q.length; while (i > 0 && q[i - 1].t > ev.t) i--; q.splice(i, 0, ev); };
    const st = new Map(nodes.map((p) => [p, { hasTx: null, reqAt: null, reqFrom: null, known: new Set() }]));
    const msgs = [], obs = [];
    const expo = () => -Math.log(1 - Math.random()) * MEAN_DELAY;
    const announce = (n, t) => {
      for (const { peer } of peers.get(n)) {
        if (st.get(n).known.has(peer)) continue;
        push({ t: t + (delaysOn ? expo() : 0), kind: "sendinv", from: n, to: peer });
      }
    };
    st.get(origin).hasTx = 0;
    announce(origin, 0);
    while (q.length) {
      const ev = q.shift();
      const { from, to, t } = ev;
      if (ev.kind === "sendinv") {
        if (st.get(from).known.has(to)) continue;      // peer announced it to us meanwhile: skip
        st.get(from).known.add(to);
        const m = { type: "inv", from, to, t0: t, t1: t + edgeOf(from, to).lat, dup: false };
        msgs.push(m);
        push({ t: m.t1, kind: "inv", from, to, m });
      } else if (ev.kind === "inv") {
        const s = st.get(to);
        s.known.add(from);
        const dup = s.hasTx !== null || s.reqAt !== null;
        ev.m.dup = dup;
        if (to === you) obs.push({ t, peer: from, requested: !dup });
        if (dup) continue;
        s.reqAt = t; s.reqFrom = from;
        const m = { type: "getdata", from: to, to: from, t0: t, t1: t + edgeOf(from, to).lat };
        msgs.push(m);
        push({ t: m.t1, kind: "getdata", from: to, to: from, m });
      } else if (ev.kind === "getdata") {
        const m = { type: "tx", from: to, to: from, t0: t, t1: t + edgeOf(from, to).lat + TX_EXTRA };
        msgs.push(m);
        push({ t: m.t1, kind: "tx", from: to, to: from, m });
      } else if (ev.kind === "tx") {
        const s = st.get(to);
        if (s.hasTx !== null) continue;
        s.hasTx = t;
        s.known.add(from);
        announce(to, t + VALIDATE);
      }
    }
    const end = d3.max(msgs, (m) => m.t1) || 1;
    return { origin, delaysOn, msgs, obs, st, end };
  }

  /* ---- drawing ---- */
  const svg = d3.select("#sim").append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  const eSel = svg.append("g").selectAll("line").data(edges).join("line").attr("class", "edge")
    .attr("x1", (e) => e.a.x).attr("y1", (e) => e.a.y).attr("x2", (e) => e.b.x).attr("y2", (e) => e.b.y);
  const msgLayer = svg.append("g");
  const nSel = svg.append("g").selectAll("circle").data(nodes).join("circle").attr("class", "simnode")
    .attr("cx", (p) => p.x).attr("cy", (p) => p.y).attr("r", (p) => (p === you ? 9 : 6.5));
  svg.append("circle").attr("class", "youring").attr("cx", you.x).attr("cy", you.y).attr("r", 13);
  svg.append("text").attr("class", "simlabel").attr("x", you.x).attr("y", you.y - 19).attr("text-anchor", "middle").text("observed node");
  const originLbl = svg.append("text").attr("class", "simlabel").attr("text-anchor", "middle").style("opacity", 0).text("origin");
  const ramp = d3.scaleSequential(d3.interpolateRgb("#ffd59e", "#7a3a05"));

  /* one-hop sequence diagram */
  const HW = 280, HH = 150, AX = 46, BX = 234, ROWS = [52, 88, 124];
  const hop = d3.select("#hop").append("svg").attr("viewBox", `0 0 ${HW} ${HH}`);
  const hopA = hop.append("text").attr("class", "hoplbl").attr("x", AX).attr("y", 16).attr("text-anchor", "middle").text("A");
  const hopB = hop.append("text").attr("class", "hoplbl").attr("x", BX).attr("y", 16).attr("text-anchor", "middle").text("B");
  hop.append("line").attr("class", "lifeline").attr("x1", AX).attr("x2", AX).attr("y1", 24).attr("y2", HH - 6);
  hop.append("line").attr("class", "lifeline").attr("x1", BX).attr("x2", BX).attr("y1", 24).attr("y2", HH - 6);
  const hopRows = ["inv", "getdata", "tx"].map((type, i) => {
    const g = hop.append("g").attr("class", `hoprow ${type}`);
    const [x1, x2] = type === "getdata" ? [BX, AX] : [AX, BX];
    g.append("line").attr("class", "track").attr("x1", x1).attr("x2", x2).attr("y1", ROWS[i]).attr("y2", ROWS[i]);
    const prog = g.append("line").attr("class", "prog").attr("x1", x1).attr("x2", x1).attr("y1", ROWS[i]).attr("y2", ROWS[i]);
    const head = g.append("path").attr("class", "head");
    g.append("text").attr("class", "hoptype").attr("x", (AX + BX) / 2).attr("y", ROWS[i] - 7).attr("text-anchor", "middle")
      .text(type === "inv" ? "inv(wtxid)" : type === "tx" ? "tx (full data)" : "getdata");
    return { type, x1, x2, y: ROWS[i], g, prog, head };
  });

  /* ---- playback state ---- */
  let run = null, t = 0, playing = false, last = null, focus = null;
  const speedEl = $("sim-speed"), delaysEl = $("sim-delays"), pauseBtn = $("sim-pause");
  const rate = () => (run ? run.end / REAL_RUN_S : 1) * +speedEl.value;

  function pickFocus() {
    if (focus && focus.tx && focus.tx.t1 > t) return focus;            // keep until its tx lands
    const gd = run.msgs.filter((m) => m.type === "getdata" && m.t0 <= t);
    if (!gd.length) return focus && focus.inv.t0 <= t ? focus : null;
    const g = gd[gd.length - 1];
    const inv = run.msgs.find((m) => m.type === "inv" && m.from === g.to && m.to === g.from && !m.dup);
    const tx = run.msgs.find((m) => m.type === "tx" && m.from === g.to && m.to === g.from);
    return { inv, getdata: g, tx, a: g.to, b: g.from };
  }

  function render() {
    if (!run) return;
    const done = t >= run.end;
    // nodes
    nSel.attr("class", (p) => {
      const s = run.st.get(p);
      if (s.hasTx !== null && s.hasTx <= t) return "simnode hastx";
      if (s.reqAt !== null && s.reqAt <= t) return "simnode invonly";
      return "simnode";
    }).style("fill", (p) => {
      const s = run.st.get(p);
      return done && s.hasTx !== null ? ramp(s.hasTx / run.end) : null;
    });
    $("ramp").hidden = !done;
    // edges that carried the full tx
    const carried = new Set(run.msgs.filter((m) => m.type === "tx" && m.t1 <= t).map((m) => edgeOf(m.from, m.to).k));
    eSel.classed("hot", (e) => carried.has(e.k));
    // messages in flight (+ duplicate invs fading at the receiver)
    const FADE = run.end * 0.04;
    const live = run.msgs.filter((m) => (m.t0 <= t && t < m.t1) || (m.dup && m.t1 <= t && t < m.t1 + FADE));
    msgLayer.selectAll("path").data(live, (m) => `${m.type}${m.from.id}-${m.to.id}`).join("path")
      .attr("class", (m) => `msg ${m.type}${m.dup && t >= m.t1 ? " dup" : ""}`)
      .attr("d", (m) => (m.type === "tx" ? "M-4.5,-4.5h9v9h-9z" : "M-3,0a3,3 0 1,0 6,0a3,3 0 1,0 -6,0"))
      .attr("transform", (m) => {
        const f = Math.min(1, (t - m.t0) / (m.t1 - m.t0));
        return `translate(${m.from.x + (m.to.x - m.from.x) * f},${m.from.y + (m.to.y - m.from.y) * f})`;
      })
      .style("opacity", (m) => (m.dup && t >= m.t1 ? 1 - (t - m.t1) / FADE : 1));
    // counters
    const sent = (type) => run.msgs.filter((m) => m.type === type && m.t0 <= t).length;
    const reached = nodes.filter((p) => { const s = run.st.get(p); return s.hasTx !== null && s.hasTx <= t; }).length;
    $("sim-stats").textContent = `Reached ${reached}/${N} · inv ${sent("inv")} · getdata ${sent("getdata")} · tx ${sent("tx")}`;
    // observed node log
    const seenObs = run.obs.filter((o) => o.t <= t);
    const ys = run.st.get(you);
    let html = seenObs.map((o) => `<li class="${o.requested ? "ok" : "no"}"><span>peer #${o.peer.id}</span><span>inv</span>` +
      `<span>at ${o.t.toFixed(2)} s</span><b>${o.requested ? "✓" : "✗"}</b></li>`).join("");
    if (ys.hasTx !== null && ys.hasTx <= t) html += `<li class="final">requested from #${ys.reqFrom.id} only</li>`;
    $("obslog").innerHTML = html;
    // one hop, up close
    focus = pickFocus();
    if (focus) {
      hopA.text(`#${focus.a.id}${focus.a === you ? " (observed)" : ""}`);
      hopB.text(`#${focus.b.id}${focus.b === you ? " (observed)" : ""}`);
      for (const r of hopRows) {
        const m = focus[r.type];
        const f = !m ? 0 : t <= m.t0 ? 0 : Math.min(1, (t - m.t0) / (m.t1 - m.t0));
        const x = r.x1 + (r.x2 - r.x1) * f, dir = Math.sign(r.x2 - r.x1);
        r.prog.attr("x2", x);
        r.head.attr("d", f > 0 ? `M${x},${r.y}l${-7 * dir},-4v8z` : "");
        r.g.classed("active", f > 0 && f < 1).classed("done", f >= 1);
      }
    }
  }

  function frame(now) {
    if (!playing) { last = null; return; }
    if (last !== null) t = Math.min(run.end * 1.001, t + ((now - last) / 1000) * rate());
    last = now;
    render();
    if (t >= run.end * 1.001) { playing = false; pauseBtn.textContent = "⏸ Pause"; render(); return; }
    requestAnimationFrame(frame);
  }
  const play = () => { if (!run) return; playing = true; pauseBtn.textContent = "⏸ Pause"; requestAnimationFrame(frame); };
  const pause = () => { playing = false; pauseBtn.textContent = "▶ Play"; };

  function start(origin) {
    run = simulate(origin, delaysEl.checked);
    t = 0; focus = null;
    originLbl.attr("x", origin.x).attr("y", origin.y - 14).style("opacity", 1);
    render();
    play();
  }
  const newOrigin = () => { const far = nodes.filter((p) => dist(p, you) > W * 0.4); return far[Math.floor(Math.random() * far.length)]; };

  $("sim-go").addEventListener("click", () => start(newOrigin()));
  pauseBtn.addEventListener("click", () => { if (!run) return; if (playing) pause(); else { if (t >= run.end) t = 0; play(); } });
  $("sim-step").addEventListener("click", () => {
    if (!run) start(newOrigin());
    pause();
    const next = d3.min(run.msgs.flatMap((m) => [m.t0, m.t1]).filter((x) => x > t + 1e-9));
    t = next ?? run.end * 1.001;
    render();
  });
  delaysEl.addEventListener("change", () => { if (run) start(run.origin); });

  // idle state: show the hop diagram's three steps
  for (const r of hopRows) r.g.classed("done", false);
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
    upd.cs = `Chainstate: fixed snapshot through block ${fmt.int(c.tip_height)} (${d})`; renderUpdated();
  }
  $("t-btc").textContent = fmt.int(Math.round(c.btc));
  $("cs-lead").textContent = `Every unspent output created up to block ${fmt.int(c.tip_height)}: ${fmt.int(c.utxos)} outputs, ${fmt.int(Math.round(c.btc))} BTC.`;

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

/* ---------- 4b. chainstate analyzer (same steps as decoder/decode_chainstate.py) ---------- */
const AN = (() => {
  const hexToBytes = (h) => {
    h = h.replace(/\s+/g, "").toLowerCase();
    if (!/^([0-9a-f]{2})*$/.test(h)) throw new Error("Not valid hex");
    return Uint8Array.from(h.match(/../g) || [], (b) => parseInt(b, 16));
  };
  const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
  function varint(buf, pos) {            // Bitcoin Core internal VARINT (serialize.h)
    let n = 0n;
    for (;;) {
      if (pos >= buf.length) throw new Error("Value ended inside a VARINT");
      const b = buf[pos++];
      n = (n << 7n) | BigInt(b & 0x7f);
      if (b & 0x80) n += 1n; else return [n, pos];
    }
  }
  function decompressAmount(x) {         // compressor.cpp DecompressAmount
    if (x === 0n) return 0n;
    x -= 1n;
    let e = x % 10n; x /= 10n; let n;
    if (e < 9n) { const d = (x % 9n) + 1n; x /= 9n; n = x * 10n + d; } else n = x + 1n;
    while (e > 0n) { n *= 10n; e -= 1n; }
    return n;
  }
  const unxor = (v, k) => v.map((b, i) => b ^ k[i % k.length]);
  async function sha256d(u) {
    const a = await crypto.subtle.digest("SHA-256", u);
    return new Uint8Array(await crypto.subtle.digest("SHA-256", a));
  }
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  async function base58check(version, payload) {
    const data = new Uint8Array([version, ...payload]);
    const full = new Uint8Array([...data, ...(await sha256d(data)).slice(0, 4)]);
    let n = BigInt("0x" + hex(full)), out = "";
    while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
    for (const b of full) { if (b === 0) out = "1" + out; else break; }
    return out;
  }
  const CH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  function segwit(ver, prog) {
    const polymod = (vals) => {
      const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
      let chk = 1;
      for (const v of vals) { const top = chk >>> 25; chk = ((chk & 0x1ffffff) << 5) ^ v;
        for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i]; }
      return chk >>> 0;
    };
    const data = [ver]; let acc = 0, bits = 0;
    for (const b of prog) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; data.push((acc >>> bits) & 31); } acc &= 0xff; }
    if (bits) data.push((acc << (5 - bits)) & 31);
    const hrp = "bc", exp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
    const pm = (polymod(exp.concat(data, [0, 0, 0, 0, 0, 0])) ^ (ver === 0 ? 1 : 0x2bc830a3)) >>> 0;
    const cs = [0, 1, 2, 3, 4, 5].map((i) => (pm >>> (5 * (5 - i))) & 31);
    return hrp + "1" + data.concat(cs).map((d) => CH[d]).join("");
  }
  async function script(buf, pos) {      // compressor.cpp script decompression
    const [ns, p] = varint(buf, pos), n = Number(ns), rest = buf.slice(p);
    if (n === 0) return { code: n, type: "P2PKH", data: rest.slice(0, 20), addr: await base58check(0x00, rest.slice(0, 20)) };
    if (n === 1) return { code: n, type: "P2SH", data: rest.slice(0, 20), addr: await base58check(0x05, rest.slice(0, 20)) };
    if (n <= 5) return { code: n, type: "P2PK", data: rest.slice(0, 32), addr: `public key ${(n <= 3 ? n : n - 2).toString(16).padStart(2, "0")}${hex(rest.slice(0, 32)).slice(0, 12)}…` };
    const s = rest.slice(0, n - 6);
    if (s.length === 22 && s[0] === 0 && s[1] === 0x14) return { code: n, type: "P2WPKH", data: s, addr: segwit(0, s.slice(2)) };
    if (s.length === 34 && s[0] === 0 && s[1] === 0x20) return { code: n, type: "P2WSH", data: s, addr: segwit(0, s.slice(2)) };
    if (s.length === 34 && s[0] === 0x51 && s[1] === 0x20) return { code: n, type: "P2TR", data: s, addr: segwit(1, s.slice(2)) };
    if (s.length && s[s.length - 1] === 0xae) return { code: n, type: "P2MS", data: s, addr: "bare multisig (no address)" };
    return { code: n, type: "Non-standard", data: s, addr: "no address" };
  }
  const seg = (cls, h, label, note = "") =>
    `<div class="seg ${cls}"><code>${h}</code><span class="sl">${label}</span>${note ? `<span class="sn">${note}</span>` : ""}</div>`;

  async function decode(keyHex, valHex, obfHex) {
    const k = hexToBytes(keyHex), v = hexToBytes(valHex), o = hexToBytes(obfHex);
    if (k[0] !== 0x43 || k.length < 34) throw new Error("Not a coin key (must start with 43 and hold a 32-byte txid)");
    const [vout] = varint(k, 33);
    const txid = hex(k.slice(1, 33).reverse());
    const u = unxor(v, o);
    const [code, p1] = varint(u, 0), [amt, p2] = varint(u, p1);
    const height = code >> 1n, cb = code & 1n, sat = decompressAmount(amt);
    const sc = await script(u, p2);
    const [, p3] = varint(u, p2);
    return `
      <div class="an-row"><span class="an-rl">KEY</span><div class="segs">
        ${seg("s-pre", hex(k.slice(0, 1)), "'C'")}
        ${seg("s-txid", hex(k.slice(1, 33)), "txid", "32 B, reversed")}
        ${seg("s-vout", hex(k.slice(33)), "vout", `= ${vout}`)}
      </div></div>
      <div class="an-row"><span class="an-rl">VALUE</span><div class="segs">
        ${seg("s-raw", hex(v), "raw", `${v.length} B as stored`)}
        <div class="xor">─XOR ${hex(o)}─▶</div>
        ${seg("s-code", hex(u.slice(0, p1)), "height×2+cb", `= ${code} → ${height} · cb ${cb}`)}
        ${seg("s-amt", hex(u.slice(p1, p2)), "amount", `${amt} → ${sat} sat`)}
        ${seg("s-type", hex(u.slice(p2, p3)), "type", `${sc.code} → ${sc.type}`)}
        ${seg("s-script", hex(u.slice(p3)), "hash/script")}
      </div></div>
      <div class="an-row result"><span class="an-rl">RESULT</span><div class="res">
        <span>txid <b>${txid}</b></span><span>vout <b>${vout}</b></span><span>height <b>${fmt.int(Number(height))}</b></span>
        <span>coinbase <b>${cb ? "yes" : "no"}</b></span><span><b>${(Number(sat) / 1e8).toFixed(8)}</b> BTC</span>
        <span><b>${sc.type}</b></span><span class="addr"><b>${sc.addr}</b></span>
      </div></div>`;
  }

  async function run() {
    const out = $("an-out");
    try { out.innerHTML = await decode($("an-key").value, $("an-val").value, $("an-obf").value); }
    catch (e) { out.innerHTML = `<p class="an-err">${e.message}</p>`; }
  }
  async function init() {
    const s = await d3.json("data/samples.json");
    $("an-obf").value = s.obf;
    const chips = $("an-chips");
    s.samples.forEach((x, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.textContent = x.label;
      b.addEventListener("click", () => {
        chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c === b));
        $("an-key").value = x.key; $("an-val").value = x.value; $("an-obf").value = s.obf;
        $("an-out").innerHTML = "";
      });
      chips.appendChild(b);
      if (i === 0) b.click();
    });
    $("an-go").addEventListener("click", run);
  }
  return { init };
})();

/* ---------- boot ---------- */
d3.json("data/nodes.json").then((n) => { renderNodes(n); return drawMap(n); }).catch((e) => console.error(e));
d3.json("data/chainstate.json").then(renderChainstate).catch((e) => console.error(e));
initGossip();
AN.init().catch((e) => console.error(e));

/* ---------- light / dark toggle (choice saved in localStorage) ---------- */
(() => {
  const btn = document.getElementById("theme"), root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const apply = t => {
    root.dataset.theme = t;
    const next = t === "dark" ? "light" : "dark";
    btn.textContent = t === "dark" ? "☀" : "☾";
    btn.setAttribute("aria-label", `Switch to ${next} mode`); btn.title = `Switch to ${next} mode`;
    if (meta) meta.content = t === "dark" ? "#0a0a0b" : "#f6f4ef";
  };
  apply(root.dataset.theme === "light" ? "light" : "dark");
  btn.addEventListener("click", () => {
    const t = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", t); apply(t);
  });
})();
