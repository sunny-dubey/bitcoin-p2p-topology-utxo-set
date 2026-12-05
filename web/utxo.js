/* UTXO decoder: one chainstate record, coloured by field. Decoding lives in utxo-codec.js. */
(() => {
  "use strict";
  const U = window.UTXO;
  const $ = (id) => document.getElementById(id);
  const hex = U.bytesToHex;
  const num = (n) => BigInt(n).toLocaleString("en-US");
  const DEMO_OBF = "b12dcefd8f872536";

  const PRESETS = [
    { name: "Block 1 reward · P2PK", real: true,
      txid: "0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098", vout: 0, height: 1, coinbase: true, btc: "50",
      addr: "0496b538e853519c726a2c91e61ec11600ae1390813a627c66fb8be7947be63c52da7589379515d4e0a604f8141781e62294721166bf621e73a82cbf2342c858ee" },
    { name: "P2PKH · 0.1 BTC",
      txid: "7d1e9a3c55b2f0e48a6c13d9e2b7f04a1c85d36e9b20f7a4c3e81d5b6a09f2e4", vout: 1, height: 345210, coinbase: false, btc: "0.1",
      addr: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" },
    { name: "P2SH · 1.23456789 BTC",
      txid: "a3f4c2e1d0b9a8f7e6d5c4b3a2918070f6e5d4c3b2a19080f7e6d5c4b3a29180", vout: 0, height: 612345, coinbase: false, btc: "1.23456789",
      addr: "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy" },
    { name: "P2WPKH · vout 300",
      txid: "5b0e8f2a9c7d4e1f3a6b8c0d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9f", vout: 300, height: 850001, coinbase: false, btc: "0.025",
      addr: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" },
    { name: "P2TR · 54,321 sat",
      txid: "e8a1c7b3f5d9e2a4c6b8d0f1e3a5c7b9d2f4e6a8c0b1d3f5e7a9c2b4d6f8e0a1", vout: 2, height: 901234, coinbase: false, btc: "0.00054321",
      addr: "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr" },
    { name: "P2WSH · 330 sat",
      txid: "f00d5a1e9b3c7d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9fa2b4c6d8e0", vout: 17, height: 834567, coinbase: false, btc: "0.0000033",
      addr: "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3" },
  ];

  const TYPE = {
    p2pkh: "P2PKH", p2sh: "P2SH", p2pk: "P2PK", p2wpkh: "P2WPKH", p2wsh: "P2WSH", p2tr: "P2TR",
    multisig: "Bare multisig", nonstandard: "Non-standard",
  };

  const btcToSats = (s) => {
    const [i, f = ""] = s.split(".");
    return BigInt(i) * 100000000n + BigInt(f.padEnd(8, "0"));
  };
  const fmtBtc = (sats) => {
    const s = BigInt(sats);
    const frac = (s % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
    return `${num(s / 100000000n)}${frac ? "." + frac : ""} BTC`;
  };

  /* ---------------------------------------------------------------- tooltip */
  const tip = $("tooltip");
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

  /* ---------------------------------------------------------------- presets */
  let preset = 0;
  const box = $("presets");
  PRESETS.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = p.name;
    b.addEventListener("click", () => load(i));
    box.appendChild(b);
  });
  function load(i) {
    preset = i;
    [...box.children].forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
    const p = PRESETS[i];
    const r = U.encodeCoin({ txid: p.txid, vout: p.vout, height: p.height, coinbase: p.coinbase, sats: btcToSats(p.btc),
      script: U.scriptFromAddress(p.addr) }, U.hexToBytes(DEMO_OBF));
    $("in-key").value = hex(r.key);
    $("in-val").value = hex(r.value);
    $("in-obf").value = DEMO_OBF;
    decode();
  }

  /* ---------------------------------------------------------------- decode + draw */
  function decode() {
    $("err").textContent = "";
    const kv = $("in-key").value;
    if (/key=/.test(kv)) {   // pasted decode_chainstate.py --raw output
      const k = kv.match(/key=([0-9a-f]+)/i), v = kv.match(/val=([0-9a-f]+)/i), o = kv.match(/obfuscation key:\s*([0-9a-f]+)/i);
      if (k) $("in-key").value = k[1];
      if (v) $("in-val").value = v[1];
      if (o) $("in-obf").value = o[1];
    }
    let d;
    try {
      d = U.decodeCoin(U.hexToBytes($("in-key").value), U.hexToBytes($("in-val").value), U.hexToBytes($("in-obf").value));
    } catch (e) {
      $("err").textContent = `Can't decode: ${e.message}`;
      return;
    }
    draw(d);
  }

  function group(field, label, bytes) {
    const cells = Array.from(bytes, (b) => `<span class="byte">${hex([b])}</span>`).join("");
    return `<div class="grp f-${field}" data-f="${field}"><div class="bytes">${cells}</div><div class="lbl">${label}</div></div>`;
  }

  function draw(d) {
    const sc = d.script;
    const k = d.key, v = d.plain;
    const voutLen = k.length - 33;
    const scriptDesc = sc.raw ? `${sc.payloadEnd - sc.payloadStart} B raw script` : sc.type === "p2pk" ? "32 B x coordinate" : "20 B hash";

    $("k-len").textContent = `${k.length} bytes`;
    $("v-len").textContent = `${d.value.length} bytes`;
    $("xor").innerHTML = d.obf.length ? `XOR <span class="mono f-obf" style="color:var(--c)">${hex(d.obf)}</span>` : "no obfuscation key";

    $("g-key").innerHTML =
      group("prefix", "<b>C</b> coin", k.slice(0, 1)) +
      group("txid", "<b>txid</b> · 32 B, reversed", k.slice(1, 33)) +
      group("vout", `<b>vout ${num(d.vout.value)}</b>`, k.slice(33));

    const segs = [
      ["code", `<b>height ${num(d.height)}</b> · ${d.coinbase ? "coinbase" : "not coinbase"}`, 0, d.code.end],
      ["amount", `<b>${fmtBtc(d.sats)}</b>`, d.amount.start, d.amount.end],
      ["size", `<b>${TYPE[sc.type]}</b>`, sc.size.start, sc.size.end],
      ["script", `<b>${scriptDesc}</b>`, sc.payloadStart, sc.payloadEnd],
    ];
    if (d.extra) segs.push(["extra", `<b>${d.extra} extra B</b>`, sc.payloadEnd, v.length]);
    $("g-val").innerHTML = segs.map(([f, l, s, e]) => group(f, l, v.slice(s, e))).join("");
    $("g-raw").innerHTML = segs.map(([f, , s, e]) => group(f, "", d.value.slice(s, e))).join("")
      .replace(/<div class="lbl"><\/div>/g, "");

    const parts = [
      ["prefix", "prefix", 1], ["txid", "txid", 32], ["vout", "vout", voutLen],
      ...segs.map(([f, , s, e]) => [f, { code: "height", amount: "amount", size: "type", script: "script", extra: "extra" }[f], e - s]),
    ];
    const total = k.length + v.length;
    $("sizebar").innerHTML = parts.map(([f, name, n]) =>
      `<span class="f-${f}" data-f="${f}" style="flex:${n}" data-tip="<b>${name}</b><br>${n} byte${n > 1 ? "s" : ""} · ${Math.round((n / total) * 100)}%">${n >= 6 ? `${name} ${n}` : n >= 2 ? n : ""}</span>`).join("");

    // decoded cards
    const addr = sc.enc ? sc.enc.address : sc.type === "p2pk" ? hex(sc.pubkey) : hex(sc.payload);
    const t = d.amt.trace;
    const cards = [
      ["txid", "Transaction ID", d.txid, "mono", `stored ${hex(d.txidLE).slice(0, 16)}… → reversed`, "span2"],
      ["vout", "Output", num(d.vout.value), "", `VARINT ${hex(k.slice(33))}`],
      ["code", "Block height", num(d.height), "", `VARINT ${hex(v.slice(0, d.code.end))} = ${num(d.code.value)} → >>1 = height, &1 = ${d.coinbase ? "coinbase" : "not coinbase"}`],
      ["amount", "Amount", fmtBtc(d.sats), "", t.zero ? "0" : `VARINT ${hex(v.slice(d.amount.start, d.amount.end))} = ${num(t.x)} → ${num(t.n)} × 10^${t.e} = ${num(d.sats)} sat`],
      ["size", "Script type", TYPE[sc.type], "", `code ${sc.nsize}${sc.raw ? ` → raw script, ${sc.nsize - 6} B` : ""}`],
      ["script", sc.enc ? "Address" : sc.type === "p2pk" ? "Public key" : "Script", addr, "mono",
        sc.enc ? (sc.enc.version !== undefined ? `Base58Check · version 0x${hex([sc.enc.version])} · checksum ${hex(sc.enc.checksum)}` : `${sc.enc.variant} · witness v${sc.enc.witver}`)
          : sc.type === "p2pk" ? (sc.uncompressed ? "uncompressed key, y rebuilt from x" : "compressed key") : "stored as is", "span2"],
    ];
    $("cards").innerHTML = cards.map(([f, kname, val, cls, how, span]) =>
      `<div class="fc f-${f} ${span || ""}" data-f="${f}"><div class="k">${kname}</div><div class="v ${cls}">${val}</div><div class="how">${how}</div>
       ${f === "txid" && preset >= 0 && PRESETS[preset].real ? `<a href="https://mempool.space/tx/${d.txid}" target="_blank" rel="noopener">mempool.space ↗</a>` : ""}</div>`).join("");
  }

  /* ---------------------------------------------------------------- hover linking: bytes ↔ size bar ↔ cards */
  const rec = $("rec"), cardsEl = $("cards");
  function hot(f) {
    for (const root of [rec, cardsEl]) {
      if (f) root.dataset.hot = f; else delete root.dataset.hot;
      root.querySelectorAll("[data-f]").forEach((el) => el.classList.toggle("hot", el.dataset.f === f));
    }
  }
  for (const root of [rec, cardsEl]) {
    root.addEventListener("mouseover", (e) => { const el = e.target.closest("[data-f]"); hot(el ? el.dataset.f : null); });
    root.addEventListener("mouseleave", () => { hot(null); hideTip(); });
  }
  $("sizebar").addEventListener("mousemove", (e) => { const s = e.target.closest("[data-tip]"); if (s) showTip(e, s.dataset.tip); });
  $("sizebar").addEventListener("mouseleave", hideTip);

  for (const id of ["in-key", "in-val", "in-obf"]) {
    $(id).addEventListener("input", () => { preset = -1; [...box.children].forEach((b) => b.setAttribute("aria-pressed", "false")); decode(); });
  }

  load(0);
})();
