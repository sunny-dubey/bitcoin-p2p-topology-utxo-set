/* UTXO decoder lab: the interactive page around utxo-codec.js. */
(() => {
  "use strict";
  const U = window.UTXO;
  const $ = (id) => document.getElementById(id);
  const hex = U.bytesToHex;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => BigInt(n).toLocaleString("en-US");
  const bin = (b, w = 8) => b.toString(2).padStart(w, "0");
  const DEMO_OBF = "b12dcefd8f872536";

  /* ---------------------------------------------------------------- fields */
  const FIELDS = {
    prefix: "Record type",
    txid: "Transaction ID",
    vout: "Output number (vout)",
    code: "Height + coinbase flag",
    amount: "Amount",
    size: "Script type / size",
    script: "Script data",
    obf: "Obfuscation key",
  };

  /* ---------------------------------------------------------------- presets */
  const PRESETS = [
    { name: "Satoshi's block 1 reward", tag: "real", real: true,
      blurb: "The reward for block 1, mined on 9 January 2009 and never spent. Paid straight to a public key, the oldest script type.",
      txid: "0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098", vout: 0, height: 1, coinbase: true, btc: "50",
      addr: "0496b538e853519c726a2c91e61ec11600ae1390813a627c66fb8be7947be63c52da7589379515d4e0a604f8141781e62294721166bf621e73a82cbf2342c858ee" },
    { name: "0.1 BTC to a 1… address", tag: "sample",
      blurb: "A classic P2PKH payment of a round amount, sent to the genesis block's address. Watch how much the round amount shrinks.",
      txid: "7d1e9a3c55b2f0e48a6c13d9e2b7f04a1c85d36e9b20f7a4c3e81d5b6a09f2e4", vout: 1, height: 345210, coinbase: false, btc: "0.1",
      addr: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" },
    { name: "1.23456789 BTC to a 3… address", tag: "sample",
      blurb: "A P2SH coin with no trailing zeros in its amount, so amount compression can't help it much.",
      txid: "a3f4c2e1d0b9a8f7e6d5c4b3a2918070f6e5d4c3b2a19080f7e6d5c4b3a29180", vout: 0, height: 612345, coinbase: false, btc: "1.23456789",
      addr: "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy" },
    { name: "SegWit bc1q…, output #300", tag: "sample",
      blurb: "A native SegWit coin. Its output number is 300, big enough to need a two-byte VARINT.",
      txid: "5b0e8f2a9c7d4e1f3a6b8c0d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9f", vout: 300, height: 850001, coinbase: false, btc: "0.025",
      addr: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" },
    { name: "Taproot bc1p…", tag: "sample",
      blurb: "A Taproot coin (2021+). Its script is stored raw, and its address uses the bech32m checksum.",
      txid: "e8a1c7b3f5d9e2a4c6b8d0f1e3a5c7b9d2f4e6a8c0b1d3f5e7a9c2b4d6f8e0a1", vout: 2, height: 901234, coinbase: false, btc: "0.00054321",
      addr: "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr" },
    { name: "330-sat data output", tag: "sample",
      blurb: "Exactly 330 sats, the dust minimum for P2WSH. Millions of these carry data instead of money and will probably never be spent.",
      txid: "f00d5a1e9b3c7d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9fa2b4c6d8e0", vout: 17, height: 834567, coinbase: false, btc: "0.0000033",
      addr: "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3" },
  ];

  function btcToSats(s) {
    const m = String(s).trim().match(/^(\d+)(?:\.(\d{0,8}))?$/);
    if (!m) throw new Error("amount must be a number of BTC with at most 8 decimals, like 0.5 or 0.00010000");
    const sats = BigInt(m[1]) * 100000000n + BigInt((m[2] || "").padEnd(8, "0"));
    if (sats > 2100000000000000n) throw new Error("that's more than 21 million BTC, the most that can ever exist");
    return sats;
  }
  const fmtBtc = (sats) => {
    const s = BigInt(sats);
    const frac = (s % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
    return `${num(s / 100000000n)}${frac ? "." + frac : ""} BTC`;
  };

  function encodePreset(p, obfHex) {
    const sats = btcToSats(p.btc);
    return U.encodeCoin({ txid: p.txid, vout: p.vout, height: p.height, coinbase: p.coinbase, sats, script: U.scriptFromAddress(p.addr) },
      U.hexToBytes(obfHex));
  }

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
  for (const t of document.querySelectorAll(".term")) {
    t.tabIndex = 0;
    t.addEventListener("mousemove", (e) => showTip(e, t.dataset.def));
    t.addEventListener("mouseleave", hideTip);
    t.addEventListener("focus", () => { const r = t.getBoundingClientRect(); showTip({ clientX: r.left, clientY: r.bottom }, t.dataset.def); });
    t.addEventListener("blur", hideTip);
  }

  /* ---------------------------------------------------------------- shared renderers */
  const sw = (field, text) => `<span class="swatch f-${field}">${text}</span>`;

  function varintTable(rv) {
    const rows = rv.steps.map((s, i) => {
      const op = i === 0 ? `${s.low7}` : `${num(s.before)} × 128 + ${s.low7}`;
      return `<tr><td class="m">${hex([s.byte])}</td>
        <td class="m"><span class="bitc ${s.more ? "bit1" : ""}">${s.byte >> 7}</span>${bin(s.low7, 7)}</td>
        <td>${s.more ? "yes, keep reading" : "no, last byte"}</td>
        <td class="m">${op}${s.more ? " <b>+ 1</b>" : ""} = ${num(s.after)}</td></tr>`;
    }).join("");
    return `<table class="t"><thead><tr><th>Byte</th><th>Bits (flag · 7 data bits)</th><th>Flag set?</th><th>Running value</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function stripRow(label, sub, bytes, fieldOf, opts = {}) {
    const cells = Array.from(bytes, (b, i) => {
      const f = opts.unknown ? null : fieldOf(i);
      const cls = opts.unknown ? "unknown" : `f-${f}`;
      const gap = !opts.unknown && i > 0 && fieldOf(i - 1) !== f ? " gap" : "";
      return `<span class="byte ${cls}${gap}" data-row="${opts.row}" data-i="${i}" ${opts.unknown ? "" : 'tabindex="-1"'}>${opts.unknown ? "··" : hex([b])}</span>`;
    }).join("");
    return `<div class="row"><span class="lbl">${label}${sub ? `<small>${sub}</small>` : ""}</span><div class="bytes">${cells}</div></div>`;
  }

  /* =================================================================
   * 1. THE LAB
   * ================================================================= */
  const S = { d: null, steps: [], step: 0, preset: 0, keyField: [], valField: [] };

  const presetBox = $("presets");
  PRESETS.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.innerHTML = `${esc(p.name)} <span class="tag">${p.tag}</span>`;
    b.addEventListener("click", () => loadPreset(i));
    presetBox.appendChild(b);
  });

  function markPreset(i) {
    S.preset = i;
    [...presetBox.children].forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
  }

  function loadPreset(i) {
    const r = encodePreset(PRESETS[i], DEMO_OBF);
    setInputs(hex(r.key), hex(r.value), DEMO_OBF);
    markPreset(i);
    decodeInputs(0);
  }

  function setInputs(k, v, o) { $("in-key").value = k; $("in-val").value = v; $("in-obf").value = o; }

  /* Accept the raw output of decode_chainstate.py --raw pasted into the key box. */
  function absorbPastedOutput() {
    const t = $("in-key").value;
    if (!/key=/.test(t)) return;
    const k = t.match(/key=([0-9a-f]+)/i), v = t.match(/val=([0-9a-f]+)/i), o = t.match(/obfuscation key:\s*([0-9a-f]+)/i);
    if (k) $("in-key").value = k[1];
    if (v) $("in-val").value = v[1];
    if (o) $("in-obf").value = o[1];
  }

  function decodeInputs(step = S.step) {
    const err = $("lab-err");
    err.textContent = "";
    absorbPastedOutput();
    try {
      const key = U.hexToBytes($("in-key").value);
      const value = U.hexToBytes($("in-val").value);
      const obf = U.hexToBytes($("in-obf").value);
      const d = U.decodeCoin(key, value, obf);
      S.d = d;
      S.keyField = Array.from(key, (_, i) => (i === 0 ? "prefix" : i < 33 ? "txid" : "vout"));
      S.valField = Array.from(d.plain, (_, i) =>
        i < d.code.end ? "code" : i < d.amount.end ? "amount" : i < d.script.size.end ? "size" : i < d.script.payloadEnd ? "script" : "raw");
      S.steps = buildSteps(d);
      go(Math.min(step, S.steps.length - 1), true);
    } catch (e) {
      err.textContent = `Can't decode this: ${e.message}.`;
      S.d = null;
    }
  }

  for (const id of ["in-key", "in-val", "in-obf"]) {
    $(id).addEventListener("input", () => { markPreset(-1); decodeInputs(); });
  }

  /* ---------------------------------------------------------------- steps */
  function buildSteps(d) {
    const sc = d.script;
    const steps = [];
    const real = S.preset >= 0 && PRESETS[S.preset].real;
    const P = S.preset >= 0 ? PRESETS[S.preset] : null;

    steps.push({
      title: "A coin is one key and one value",
      hl: { key: [0, d.key.length], raw: [0, d.value.length] },
      html: `${P ? `<p><b>${esc(P.name)}.</b> ${esc(P.blurb)}</p>` : ""}
        <p>LevelDB stores pairs of bytes. The <b>key</b> (${d.key.length} bytes) says <i>which</i> coin this is. The <b>value</b>
        (${d.value.length} bytes) says what the coin is worth and who can spend it.</p>
        <p>The value looks like noise. That's on purpose, and step 5 undoes it. First, the key.</p>
        <p class="why">LevelDB keeps keys sorted, so all coins from one transaction sit next to each other and a node can check
        "does this coin exist?" with a single lookup. It does that for every input of every transaction it sees.</p>`,
    });

    steps.push({
      title: "Byte 1: what kind of record this is",
      hl: { key: [0, 1] }, field: "prefix",
      html: `<p>The first byte is ${sw("prefix", "43")}. In ASCII, 0x43 is the letter <b>C</b>, for <b>c</b>oin.</p>
        <table class="t"><thead><tr><th>First byte</th><th>Record</th><th>How many</th></tr></thead><tbody>
          <tr class="hit"><td class="m">43 "C"</td><td>One unspent coin</td><td>~170 million</td></tr>
          <tr><td class="m">42 "B"</td><td>Hash of the block this UTXO set matches</td><td>1</td></tr>
          <tr><td class="m">0e 00 "obfuscate_key"</td><td>The 8-byte XOR key (step 4)</td><td>1</td></tr></tbody></table>
        <p class="why">One database holds several kinds of records, so each key starts with a tag that says which kind it is.</p>`,
    });

    const le = hex(d.txidLE);
    steps.push({
      title: "The next 32 bytes: the transaction ID, backwards",
      hl: { key: [1, 33] }, field: "txid", reveal: ["txid"],
      html: `<p>A coin is an output of some earlier transaction, so the key names that transaction by its ID, a 32-byte hash.
        It's stored in <b>reverse byte order</b>:</p>
        <div class="calc"><span class="c">stored  </span>${le.slice(0, 8)}…${le.slice(-8)}
<span class="c">reverse </span>${d.txid.slice(0, 8)}…${d.txid.slice(-8)}   <span class="c">← what explorers show</span></div>
        <p>Read the stored bytes from the last one to the first and you get the txid you'd paste into a block explorer:</p>
        <p>${sw("txid", d.txid)}</p>
        <p class="why">Bitcoin Core treats a hash as one huge 256-bit number and writes it least significant byte first
        (little-endian), the native order of most CPUs. People display it most significant byte first, like normal numbers.</p>`,
    });

    steps.push({
      title: "The rest of the key: which output of that transaction",
      hl: { key: [33, d.key.length] }, field: "vout", reveal: ["vout"],
      html: `<p>One transaction can create many outputs (pay several people, plus change). This number says which one: output
        <b>#${num(d.vout.value)}</b>. It's written as a <b>VARINT</b>, a variable-length number. Small numbers take one byte.</p>
        ${varintTable(d.vout)}
        <p class="why">The top bit of each byte says whether another byte follows. Chapter 3 below lets you play with this,
        including the odd-looking <b>+ 1</b>.</p>`,
    });

    const n = Math.min(d.value.length, 8);
    const xrows = Array.from({ length: n }, (_, i) => {
      const k = d.obf.length ? d.obf[i % d.obf.length] : 0;
      return `<tr><td class="m">${hex([d.value[i]])}</td><td class="m">${bin(d.value[i])}</td><td class="m">${hex([k])} ${bin(k)}</td><td class="m"><b>${hex([d.plain[i]])}</b> ${bin(d.plain[i])}</td></tr>`;
    }).join("");
    steps.push({
      title: "Unscramble the value with XOR",
      hl: { raw: [0, d.value.length], obf: [0, d.value.length], plain: [0, d.value.length] }, field: "obf", unlock: true,
      html: d.obf.length ? `<p>Each value is XOR-ed with the 8-byte obfuscation key ${sw("obf", hex(d.obf))}, repeated as often as needed.
        XOR flips each bit where the key has a 1. Doing it a second time flips the same bits back:</p>
        <table class="t"><thead><tr><th>Stored</th><th>Bits</th><th>⊕ Key byte</th><th>= Real byte</th></tr></thead><tbody>${xrows}</tbody></table>
        <p>${d.value.length > n ? `…and so on for all ${d.value.length} bytes. ` : ""}The bottom row of the strip is now readable.</p>
        <p class="why">This isn't security: the key sits in the same folder, under the key <code>0e 00 "obfuscate_key"</code>.
        It exists because antivirus software kept flagging, and sometimes deleting, database files whose bytes happened to match a
        virus signature. With a random key per node, the same coin looks different on every disk.</p>`
        : `<p>This database has <b>no obfuscation key</b> (older nodes didn't use one), so the stored bytes are already the real bytes.</p>`,
    });

    const c = d.code.value;
    steps.push({
      title: "First field of the value: block height and coinbase flag",
      hl: { plain: [0, d.code.end] }, field: "code", reveal: ["height", "coinbase"],
      html: `<p>Another VARINT. It packs two facts into one number:</p>
        ${varintTable(d.code)}
        <div class="calc">code       = ${num(c)}  <span class="c">= binary</span> ${c.toString(2).slice(0, -1)}<b>${c.toString(2).slice(-1)}</b>
<span class="c">last bit</span>   = <b>${c & 1n}</b>  <span class="c">→ coinbase:</span> ${d.coinbase ? "yes" : "no"}
<span class="c">the rest</span>   = ${num(c)} >> 1 = <b>${num(d.height)}</b>  <span class="c">→ created in block</span> ${num(d.height)}</div>
        <p>${d.coinbase ? "This is a <b>coinbase</b> coin: brand-new bitcoin paid to a miner as a block reward." : "Not a coinbase, so it came from an ordinary payment."}</p>
        <p class="why">The node needs the height to enforce one rule: a miner's reward can't be spent until 100 blocks later
        (in case the block gets replaced). Sharing one number saves a byte on every one of 170 million coins.</p>`,
    });

    const t = d.amt.trace;
    const walk = t.zero ? `x = 0  → amount is 0` :
      `x            = ${num(t.x)}          <span class="c">(the VARINT above)</span>
x − 1        = ${num(t.x - 1n)}
e = ${num(t.x - 1n)} mod 10 = <b>${t.e}</b>          <span class="c">← how many zeros to put back</span>
rest = ${num(t.x - 1n)} ÷ 10 = ${num(t.rest)}
${t.e < 9n ? `d = (${num(t.rest)} mod 9) + 1 = <b>${t.d}</b>     <span class="c">← last non-zero digit</span>
head = ${num(t.rest)} ÷ 9 = ${num(t.head)}
n = head × 10 + d = <b>${num(t.n)}</b>` : `n = rest + 1 = <b>${num(t.n)}</b>         <span class="c">(e = 9: special case for huge round amounts)</span>`}
amount = ${num(t.n)} × 10^${t.e} = <b>${num(d.sats)} sats</b> = <b>${fmtBtc(d.sats)}</b>`;
    steps.push({
      title: "Second field: the amount, compressed",
      hl: { plain: [d.amount.start, d.amount.end] }, field: "amount", reveal: ["amount"],
      html: `<p>Amounts are stored in satoshis (1 BTC = 100,000,000 sats), but not directly. First read the VARINT:</p>
        ${varintTable(d.amount)}
        <p>Then undo the amount compression (all divisions round down):</p>
        <div class="calc">${walk}</div>
        <p>${d.amount.end - d.amount.start} byte(s) instead of the 8 a plain 64-bit number would take. Chapter 4 shows how the compression works in the forward direction.</p>`,
    });

    const codes = [
      [0, "P2PKH (1… address)", "20-byte public key hash"],
      [1, "P2SH (3… address)", "20-byte script hash"],
      ["2, 3", "P2PK, compressed key", "32-byte x coordinate"],
      ["4, 5", "P2PK, uncompressed key", "32-byte x coordinate (y is rebuilt)"],
      ["6 or more", "Any other script, stored raw", "size − 6 bytes of script"],
    ];
    const hit = sc.nsize <= 1 ? sc.nsize : sc.nsize <= 3 ? 2 : sc.nsize <= 5 ? 3 : 4;
    steps.push({
      title: "Third field: what kind of lock is on the coin",
      hl: { plain: [sc.size.start, sc.size.end] }, field: "size", reveal: ["type"],
      html: `<p>Every coin carries a small program, the <b>script</b>, that says what's needed to spend it (usually: a signature from a certain key).
        Scripts are repetitive, so the common kinds are replaced by a one-byte code. This VARINT is that code:</p>
        ${varintTable(sc.size)}
        <table class="t"><thead><tr><th>Code</th><th>Script type</th><th>What follows</th></tr></thead><tbody>
          ${codes.map((r, i) => `<tr class="${i === hit ? "hit" : ""}"><td class="m">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join("")}
        </tbody></table>
        <p>Code <b>${sc.nsize}</b>: ${sc.raw ? `a raw script of ${sc.nsize} − 6 = <b>${sc.nsize - 6} bytes</b> follows. Looking inside it, it's <b>${typeName(sc.type)}</b>.` : `<b>${typeName(sc.type)}</b>.`}</p>`,
    });

    steps.push({ title: "Last field: the script data, and the address", hl: { plain: [sc.payloadStart, sc.payloadEnd] }, field: "script",
      reveal: ["address"], html: payloadHtml(sc) });

    const naive = 32 + 4 + 4 + 1 + 8 + scriptLen(sc);
    const total = d.key.length + d.value.length;
    steps.push({
      title: "Done: the whole coin",
      hl: { key: [0, d.key.length], plain: [0, d.plain.length] },
      html: `<p>That's the complete record: <b>${total} bytes</b> on disk (${d.key.length} key + ${d.value.length} value).
        Written out plainly (32-byte txid, 4-byte vout, 4-byte height, 1-byte flag, 8-byte amount, full script) it would be about
        <b>${naive} bytes</b>. The tricks save ~${Math.round((1 - total / naive) * 100)}%, which across 170 million coins is gigabytes.</p>
        ${d.extra ? `<p class="err">${d.extra} unexpected byte(s) after the script. A real record has none.</p>` : ""}
        <p><b>What the record doesn't contain:</b> who sent it, when (other than the block), any history, fees, signatures, or
        an account balance. The UTXO set answers just one question, fast: <i>does this coin exist, and is it unspent?</i>
        When the coin is spent, the record is deleted.</p>
        <p class="why">Try it: change one hex digit in the value above and watch which fields break. Or build your own record in chapter 2.</p>`,
    });
    if (real) steps[steps.length - 1].html += `<p>This one's real: <a href="https://mempool.space/tx/${d.txid}" target="_blank" rel="noopener">look it up on mempool.space ↗</a></p>`;
    return steps;
  }

  const typeName = (t) => ({
    p2pkh: "P2PKH (pay to public key hash)", p2sh: "P2SH (pay to script hash)", p2pk: "P2PK (pay to public key)",
    p2wpkh: "P2WPKH (native SegWit, v0)", p2wsh: "P2WSH (SegWit script, v0)", p2tr: "P2TR (Taproot, SegWit v1)",
    multisig: "bare multisig", nonstandard: "a non-standard script",
  }[t]);

  function scriptLen(sc) {
    return { p2pkh: 25, p2sh: 23 }[sc.type] ?? (sc.type === "p2pk" ? (sc.uncompressed ? 67 : 35) : sc.payload.length);
  }

  function payloadHtml(sc) {
    const h = hex(sc.payload);
    if (sc.type === "p2pkh" || sc.type === "p2sh") {
      const e = sc.enc;
      const full = sc.type === "p2pkh" ? `OP_DUP OP_HASH160 <b>&lt;20 bytes&gt;</b> OP_EQUALVERIFY OP_CHECKSIG` : `OP_HASH160 <b>&lt;20 bytes&gt;</b> OP_EQUAL`;
      return `<p>The 20 bytes are a hash: of a public key (P2PKH) or of a script (P2SH). The rest of the script is always the same,
        so it isn't stored. Bitcoin Core rebuilds it on read:</p>
        <div class="calc">${full}   <span class="c">(${scriptLen(sc)} bytes, stored as 21)</span></div>
        <p>To turn the hash into an address, use <b>Base58Check</b>:</p>
        <div class="calc"><span class="c">1. version byte  </span>${hex([e.version])}  <span class="c">(${e.version ? "05 = P2SH, gives addresses starting with 3" : "00 = P2PKH, gives addresses starting with 1"})</span>
<span class="c">2. + hash        </span>${h}
<span class="c">3. + checksum    </span>${hex(e.checksum)}  <span class="c">(first 4 bytes of SHA-256(SHA-256(1+2)))</span>
<span class="c">4. as base 58    </span><b>${e.address}</b></div>
        <p>${sw("script", e.address)}</p>
        <p class="why">Base58 drops look-alike characters (0, O, I, l). The checksum catches typos: change one character and the address is rejected.</p>`;
    }
    if (sc.type === "p2pk") {
      return `<p>A pay-to-public-key coin, the kind Satoshi's early mining rewards used. The script is just
        <code>&lt;public key&gt; OP_CHECKSIG</code>. A public key is a point (x, y) on the secp256k1 curve, and only x is stored:</p>
        <div class="calc"><span class="c">code ${sc.nsize} → prefix   </span>${hex([sc.prefix])}  <span class="c">(${sc.prefix & 1 ? "odd y" : "even y"})</span>
<span class="c">x (stored)          </span>${h}</div>
        ${sc.uncompressed ? `<p>The original key was <b>uncompressed</b> (65 bytes, with y written out). Since y² = x³ + 7, y can be recomputed
        from x, and the code says which of the two square roots to pick. Bitcoin Core rebuilds the full key:</p>
        <div class="calc">${hex(sc.pubkey).replace(/(.{66})/g, "$1\n")}</div>
        <p>67 bytes of script stored in 33. On 2009-era coins that adds up.</p>` : `<p>Full key: ${sw("script", hex(sc.pubkey))}</p>`}
        <p class="why">P2PK has no official address format. Explorers often show the 1… address of the same key, but the coin is locked to the key itself.</p>`;
    }
    if (sc.enc) {
      const e = sc.enc;
      const ver = sc.payload[0] === 0 ? 0 : sc.payload[0] - 0x50;
      return `<p>SegWit scripts aren't compressed further. They're already short: a version and a <b>witness program</b>.</p>
        <div class="calc"><span class="c">${hex([sc.payload[0]])}   </span>witness version ${ver}  <span class="c">(${ver ? "OP_1" : "OP_0"})</span>
<span class="c">${hex([sc.payload[1]])}   </span>push ${sc.payload[1]} bytes
<span class="c">       </span>${h.slice(4)}  <span class="c">← ${sc.type === "p2wpkh" ? "public key hash" : sc.type === "p2wsh" ? "script hash (SHA-256)" : "Taproot output key"}</span></div>
        <p>The address is <b>${e.variant}</b> (BIP${ver ? "350" : "173"}): the human-readable part <code>bc</code>, a separator <code>1</code>,
        the version, the program regrouped into ${e.groups.length} five-bit characters, and a 6-character checksum:</p>
        <div class="calc">bc 1 <b>${"qpzry9x8gf2tvdw0s3jn54khce6mua7l"[ver]}</b> ${e.address.slice(4, -6)} <b>${e.address.slice(-6)}</b>
<span class="c">hrp · sep · version · program · checksum</span></div>
        <p>${sw("script", e.address)}</p>
        <p class="why">Bech32 uses only lowercase letters and digits that are hard to confuse, and its checksum can locate typos, not just detect them.
        ${ver ? "Taproot switched to bech32m because of a flaw in the original checksum constant." : ""}</p>`;
    }
    return `<p>A script that isn't one of the standard shapes, stored as is (${sc.payload.length} bytes):</p>
      <div class="calc">${h.replace(/(.{64})/g, "$1\n")}</div>
      <p class="why">${sc.type === "multisig" ? "It ends in OP_CHECKMULTISIG (0xae): spending it needs several signatures." : "There's no address format for it."}</p>`;
  }

  /* ---------------------------------------------------------------- render */
  function go(i, force) {
    if (!S.d) return;
    i = Math.max(0, Math.min(S.steps.length - 1, i));
    if (i === S.step && !force) return;
    S.step = i;
    render();
  }

  const UNLOCK_AT = 4; // the XOR step

  function render() {
    const d = S.d, st = S.steps[S.step], unlocked = S.step >= UNLOCK_AT;
    const valFieldRaw = (i) => (unlocked ? S.valField[i] : "raw");
    const obfRep = d.obf.length ? Uint8Array.from(d.value, (_, i) => d.obf[i % d.obf.length]) : new Uint8Array(0);
    $("strip").innerHTML =
      stripRow("Key", `${d.key.length} bytes`, d.key, (i) => S.keyField[i], { row: "key" }) +
      stripRow("Value, stored", `${d.value.length} bytes`, d.value, valFieldRaw, { row: "raw" }) +
      (unlocked && obfRep.length ? stripRow("⊕ XOR key", "repeated", obfRep, () => "obf", { row: "obf" }) : "") +
      stripRow("= Value, real", unlocked ? "readable" : "after step 5", d.plain, (i) => S.valField[i], { row: "plain", unknown: !unlocked });

    for (const el of $("strip").querySelectorAll(".byte:not(.unknown)")) {
      const r = st.hl[el.dataset.row];
      const i = +el.dataset.i;
      const on = r && i >= r[0] && i < r[1];
      el.classList.toggle("on", !!on && S.step > 0 && S.step < S.steps.length - 1);
      el.classList.toggle("dim", !on);
    }

    const used = new Set([...S.keyField, ...(unlocked ? S.valField : [])]);
    if (unlocked && d.obf.length) used.add("obf");
    $("legend").innerHTML = Object.entries(FIELDS).filter(([f]) => used.has(f))
      .map(([f, name]) => `<span class="f-${f}" data-field="${f}"><i></i>${name}</span>`).join("");

    $("dots").innerHTML = S.steps.map((s, j) =>
      `<button type="button" role="tab" aria-selected="${j === S.step}" class="${j === S.step ? "cur" : j < S.step ? "done" : ""}" data-j="${j}" title="${esc(s.title)}">${j + 1}</button>`).join("");
    $("prev").disabled = S.step === 0;
    $("next").disabled = S.step === S.steps.length - 1;
    $("next").textContent = S.step === S.steps.length - 2 ? "Finish →" : "Next →";

    $("panel").innerHTML = `<p class="stepk">Step ${S.step + 1} of ${S.steps.length}</p><h3>${st.title}</h3>${st.html}`;
    renderResult();
  }

  let lastRevealed = new Set();
  function renderResult() {
    const d = S.d, sc = d.script;
    const revealed = new Set();
    S.steps.slice(0, S.step + 1).forEach((s) => (s.reveal || []).forEach((r) => revealed.add(r)));
    const addr = sc.enc ? sc.enc.address : sc.type === "p2pk" ? `public key ${hex(sc.pubkey).slice(0, 18)}…` : `script ${hex(sc.payload).slice(0, 18)}…`;
    const rows = [
      ["txid", "txid", "Transaction ID", d.txid],
      ["vout", "vout", "Output #", num(d.vout.value)],
      ["height", "code", "Created in block", num(d.height)],
      ["coinbase", "code", "Miner's reward?", d.coinbase ? "yes (coinbase)" : "no"],
      ["amount", "amount", "Amount", `${fmtBtc(d.sats)}<br><small>${num(d.sats)} sats</small>`],
      ["type", "size", "Script type", typeName(sc.type)],
      ["address", "script", "Spendable by", addr],
    ];
    $("result").innerHTML = rows.map(([k, f, label, v]) => {
      const on = revealed.has(k);
      return `<div class="f-${f}"><dt><i></i>${label}</dt><dd class="${on ? (lastRevealed.has(k) ? "" : "fresh") : "pending"}">${on ? v : "not decoded yet"}</dd></div>`;
    }).join("");
    lastRevealed = revealed;
    const P = S.preset >= 0 ? PRESETS[S.preset] : null;
    $("result-note").innerHTML = !P ? "Decoded from the hex you entered."
      : P.real ? `A real coin in today's UTXO set. <a href="https://mempool.space/tx/${d.txid}" target="_blank" rel="noopener">Explorer ↗</a>`
      : "Sample coin: real format, invented txid, so it won't be on an explorer.";
  }

  $("prev").addEventListener("click", () => go(S.step - 1));
  $("next").addEventListener("click", () => go(S.step + 1));
  $("dots").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(+b.dataset.j); });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    const lab = $("lab").getBoundingClientRect();
    if (lab.bottom < 0 || lab.top > innerHeight) return;
    if (e.key === "ArrowRight") { go(S.step + 1); e.preventDefault(); }
    if (e.key === "ArrowLeft") { go(S.step - 1); e.preventDefault(); }
  });

  /* Hover a byte for its meaning; click to jump to the step that explains it. */
  function fieldAt(row, i) {
    if (row === "key") return S.keyField[i];
    if (row === "obf") return "obf";
    return S.step >= UNLOCK_AT ? S.valField[i] : null;
  }
  $("strip").addEventListener("mousemove", (e) => {
    const b = e.target.closest(".byte:not(.unknown)");
    if (!b) return hideTip();
    const f = fieldAt(b.dataset.row, +b.dataset.i);
    const v = parseInt(b.textContent, 16);
    showTip(e, `<b>${f ? FIELDS[f] || "Extra byte" : "Scrambled (see step 5)"}</b><br>byte ${+b.dataset.i + 1} · 0x${b.textContent} = ${v} = ${bin(v)}`
      + (f && f !== "raw" ? `<br><small>click to jump to its step</small>` : ""));
  });
  $("strip").addEventListener("mouseleave", hideTip);
  $("strip").addEventListener("click", (e) => {
    const b = e.target.closest(".byte:not(.unknown)");
    if (!b) return;
    const f = fieldAt(b.dataset.row, +b.dataset.i) || "obf";
    const j = S.steps.findIndex((s) => s.field === f);
    if (j >= 0) go(j);
  });
  $("legend").addEventListener("click", (e) => {
    const s = e.target.closest("[data-field]");
    if (!s) return;
    const j = S.steps.findIndex((x) => x.field === s.dataset.field);
    if (j >= 0) go(j);
  });

  /* =================================================================
   * 2. BUILD A COIN
   * ================================================================= */
  const randTxid = () => hex(crypto.getRandomValues(new Uint8Array(32)));
  $("b-txid").value = randTxid();
  $("b-obf").value = DEMO_OBF;
  let built = null;

  function build() {
    const err = $("b-err"), out = $("b-out");
    err.textContent = "";
    try {
      const vout = BigInt($("b-vout").value || 0), height = BigInt($("b-height").value || 0);
      if (vout < 0n || height < 0n) throw new Error("vout and height can't be negative");
      const addr = $("b-addr").value.trim();
      if (!addr) throw new Error("enter an address or a public key");
      const script = U.scriptFromAddress(addr);
      const sats = btcToSats($("b-amount").value);
      const obf = U.hexToBytes($("b-obf").value);
      const r = U.encodeCoin({ txid: $("b-txid").value.trim(), vout, height, coinbase: $("b-cb").checked, sats, script }, obf);
      const d = U.decodeCoin(r.key, r.value, obf);
      built = { key: hex(r.key), value: hex(r.value), obf: hex(obf) };
      const kf = (i) => (i === 0 ? "prefix" : i < 33 ? "txid" : "vout");
      const vf = (i) => (i < d.code.end ? "code" : i < d.amount.end ? "amount" : i < d.script.size.end ? "size" : "script");
      const total = r.key.length + r.value.length, naive = 32 + 4 + 4 + 1 + 8 + script.length;
      out.innerHTML = `<div class="strip">
          ${stripRow("Key", `${r.key.length} bytes`, r.key, kf, { row: "bk" })}
          ${stripRow("Value, real", `${r.plain.length} bytes`, r.plain, vf, { row: "bp" })}
          ${obf.length ? stripRow("Value, stored", "after XOR", r.value, () => "raw", { row: "bv" }) : ""}
        </div>
        <div class="hexline"><span>Key</span><code>${built.key}</code></div>
        <div class="hexline"><span>Value</span><code>${built.value}</code></div>
        <div class="sizes">
          <div class="tile"><span class="label">On disk</span><span class="value">${total} B</span><span class="hint">key ${r.key.length} + value ${r.value.length}</span></div>
          <div class="tile"><span class="label">Written out plainly</span><span class="value">${naive} B</span><span class="hint">full script is ${script.length} bytes</span></div>
          <div class="tile"><span class="label">Saved</span><span class="value">${Math.round((1 - total / naive) * 100)}%</span><span class="hint">script type: ${esc(d.script.type)}</span></div>
        </div>
        <div><button class="btn primary" id="b-send" type="button">Decode this in the lab ↑</button>
          <button class="btn" id="b-rand" type="button">Random txid</button></div>`;
      $("b-send").addEventListener("click", () => {
        setInputs(built.key, built.value, built.obf);
        markPreset(-1);
        decodeInputs(0);
        $("lab").scrollIntoView({ behavior: "smooth" });
      });
      $("b-rand").addEventListener("click", () => { $("b-txid").value = randTxid(); build(); });
    } catch (e) {
      err.textContent = `Can't build it: ${e.message}.`;
      out.innerHTML = "";
    }
  }
  for (const id of ["b-txid", "b-vout", "b-height", "b-amount", "b-cb", "b-obf", "b-addr"]) $(id).addEventListener("input", build);

  /* =================================================================
   * 3. VARINT PLAYGROUND
   * ================================================================= */
  const vIn = $("v-in"), vRange = $("v-range");
  [0, 127, 128, 300, 16511, 16512, 840000].forEach((n) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.textContent = n.toLocaleString("en-US");
    b.addEventListener("click", () => { vIn.value = n; vRange.value = n; varint(); });
    $("v-chips").appendChild(b);
  });

  function varint() {
    let n;
    try { n = BigInt(vIn.value || 0); if (n < 0n) throw 0; } catch { $("v-out").innerHTML = `<p class="err">Enter a whole number ≥ 0.</p>`; return; }
    const bytes = U.writeVarint(n);
    let m = n;
    const rows = [];
    for (let len = 0; ; len++) {
      const low = Number(m & 0x7fn);
      const byte = low | (len ? 0x80 : 0);
      rows.push(`<tr><td class="m">${num(m)}</td><td class="m">${bin(low, 7)} = ${low}</td>
        <td class="m"><span class="bitc ${len ? "bit1" : ""}">${len ? 1 : 0}</span>${bin(low, 7)} = ${hex([byte])}</td>
        <td class="m">${m <= 0x7fn ? "done" : `(${num(m)} >> 7) <b>− 1</b> = ${num((m >> 7n) - 1n)}`}</td></tr>`);
      if (m <= 0x7fn) break;
      m = (m >> 7n) - 1n;
    }
    $("v-out").innerHTML = `
      <div class="bigbytes">${Array.from(bytes, (b) => `<div class="bb"><div class="h">${hex([b])}</div><div class="b"><span class="bitc ${b & 0x80 ? "bit1" : ""}">${b >> 7}</span>${bin(b & 0x7f, 7)}</div></div>`).join("")}</div>
      <p><b>${num(n)}</b> takes <b>${bytes.length} byte${bytes.length > 1 ? "s" : ""}</b> instead of 8. The underlined top bit is 1 on every byte except the last.</p>
      <p class="note">How it's written: take the low 7 bits, then shift right by 7 and subtract 1, until the number fits in 7 bits. The bytes come out last-first, so they're written in reverse.</p>
      <table class="t"><thead><tr><th>Number left</th><th>Low 7 bits</th><th>Byte (flag + bits)</th><th>Next</th></tr></thead><tbody>${rows.join("")}</tbody></table>
      <table class="t"><thead><tr><th>Bytes</th><th>Covers</th><th>Typical use in a coin</th></tr></thead><tbody>
        <tr class="${bytes.length === 1 ? "hit" : ""}"><td>1</td><td>0 – 127</td><td>most vout numbers, script codes</td></tr>
        <tr class="${bytes.length === 2 ? "hit" : ""}"><td>2</td><td>128 – 16,511</td><td>large vouts, small compressed amounts</td></tr>
        <tr class="${bytes.length === 3 ? "hit" : ""}"><td>3</td><td>16,512 – 2,113,663</td><td>height × 2 (heights up to ~1 million)</td></tr>
        <tr class="${bytes.length > 3 ? "hit" : ""}"><td>4+</td><td>2,113,664 and up</td><td>amounts with few trailing zeros</td></tr></tbody></table>
      <p class="takeaway">Why the <b>− 1</b>? Without it, <code>80 00</code> and <code>00</code> would both mean 0: two spellings for one number.
        Subtracting 1 at each step (and adding it back when reading) gives every number exactly one encoding, and a little extra
        range for free: two bytes reach 16,511 instead of 16,383.</p>`;
  }
  vIn.addEventListener("input", () => { vRange.value = vIn.value; varint(); });
  vRange.addEventListener("input", () => { vIn.value = vRange.value; varint(); });

  /* =================================================================
   * 4. AMOUNT PLAYGROUND
   * ================================================================= */
  ["50", "0.1", "1.23456789", "0.0000033", "0.00010000", "21000000"].forEach((s) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.textContent = `${s} BTC`;
    b.addEventListener("click", () => { $("a-in").value = s; amount(); });
    $("a-chips").appendChild(b);
  });

  function amount() {
    let sats;
    try { sats = btcToSats($("a-in").value); } catch (e) { $("a-out").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const x = U.compressAmount(sats);
    const vb = U.writeVarint(x);
    const rawVb = U.writeVarint(sats);
    let body;
    if (sats === 0n) body = `0 sats is stored as 0.`;
    else {
      let n = sats, e = 0n;
      while (n % 10n === 0n && e < 9n) { n /= 10n; e++; }
      body = e < 9n
        ? `amount          = ${num(sats)} sats
strip zeros     = <b>${num(n)}</b> × 10^<b>${e}</b>        <span class="c">e = ${e}</span>
last digit      d = ${num(n % 10n)}            <span class="c">(never 0: zeros were stripped, so only 9 choices)</span>
the rest        n = ${num(n / 10n)}
x = 1 + (n × 9 + d − 1) × 10 + e
  = 1 + (${num(n / 10n)} × 9 + ${num(n % 10n)} − 1) × 10 + ${e}
  = <b>${num(x)}</b>`
        : `amount          = ${num(sats)} sats
strip zeros     = <b>${num(n)}</b> × 10^<b>9</b>     <span class="c">(9 or more zeros: special case)</span>
x = 1 + (n − 1) × 10 + 9 = <b>${num(x)}</b>`;
    }
    $("a-out").innerHTML = `<div class="calc">${body}</div>
      <div class="bigbytes">${Array.from(vb, (b) => `<div class="bb"><div class="h">${hex([b])}</div><div class="b">${bin(b)}</div></div>`).join("")}</div>
      <p><b>${fmtBtc(sats)}</b> is stored as VARINT(${num(x)}): <b>${vb.length} byte${vb.length > 1 ? "s" : ""}</b>.
        Without compression it would be VARINT(${num(sats)}) = ${rawVb.length} bytes, or 8 as a plain 64-bit number.</p>
      <p class="takeaway">The last decimal digit of x is the zero count (e), so decoding starts with <code>(x − 1) mod 10</code>.
        Multiplying by 9 instead of 10 works because d can only be 1–9. The result: round amounts like 0.1 BTC fit in one byte.</p>`;
  }
  $("a-in").addEventListener("input", amount);

  /* =================================================================
   * 5. QUIZ
   * ================================================================= */
  const QUIZ = [
    { q: "A chainstate key starts with the byte 0x43. What does it mean?",
      opts: ["It's a coin record ('C')", "The coin is 43 blocks old", "Script type 43"], a: 0,
      why: "0x43 is ASCII 'C'. Every coin key starts with it; other record types use other prefixes." },
    { q: "Why does the txid in the key look reversed compared to a block explorer?",
      opts: ["It's encrypted", "Bitcoin Core writes hashes as little-endian numbers", "To save space"], a: 1,
      why: "Same 32 bytes, opposite order. Reversing changes nothing about size or security." },
    { q: "After un-XOR, the first VARINT decodes to 1001. What do you know?",
      opts: ["Height 1001, not coinbase", "Height 500, coinbase", "Height 500, not coinbase"], a: 1,
      why: "1001 >> 1 = 500 is the height; 1001 is odd, so the last bit says coinbase." },
    { q: "A compressed amount of 9 decodes to…",
      opts: ["9 sats", "0.09 BTC", "1 BTC"], a: 2,
      why: "x − 1 = 8, so e = 8 and rest = 0. d = 0 mod 9 + 1 = 1, n = 1. 1 × 10^8 sats = 1 BTC." },
    { q: "The script size byte is 0x00. What follows?",
      opts: ["Nothing, an empty script", "A 20-byte public key hash (P2PKH)", "A 32-byte x coordinate"], a: 1,
      why: "Codes 0–5 are shorthand for common scripts. 0 means P2PKH: only the 20-byte hash is stored." },
    { q: "Does the XOR obfuscation protect your coins?",
      opts: ["Yes, it encrypts the UTXO set", "No, the key is stored in the same database", "Only for coinbase coins"], a: 1,
      why: "It only stops antivirus software from matching byte patterns in the files. Anyone with the folder can undo it." },
  ];
  const answered = new Map();
  $("quizbox").innerHTML = QUIZ.map((x, i) => `<div class="q1" data-i="${i}"><p>${i + 1}. ${x.q}</p>
    <div class="opts">${x.opts.map((o, j) => `<button type="button" data-j="${j}">${o}</button>`).join("")}</div><p class="fb"></p></div>`).join("");
  $("quizbox").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const box = b.closest(".q1"), i = +box.dataset.i, j = +b.dataset.j, x = QUIZ[i];
    if (!answered.has(i)) answered.set(i, j === x.a);
    box.querySelectorAll("button").forEach((btn) => btn.classList.remove("right", "wrong"));
    b.classList.add(j === x.a ? "right" : "wrong");
    box.querySelector(".fb").textContent = (j === x.a ? "Right. " : "Not quite. ") + x.why;
    const right = [...answered.values()].filter(Boolean).length;
    $("score").textContent = `First-try score: ${right} of ${answered.size} answered (${QUIZ.length} questions).`;
  });

  /* ---------------------------------------------------------------- start */
  loadPreset(0);
  build();
  varint();
  amount();
})();
