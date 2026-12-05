/* utxo-codec.js: encode and decode Bitcoin Core chainstate coin records, with a trace of every step.
 * A browser port of decoder/decode_chainstate.py (plus the encoder, so you can build your own coins).
 * Pure functions, no DOM. Works in the browser (window.UTXO) and in Node (module.exports) for tests.
 *
 * Record format (Bitcoin Core >= 0.15, coins.cpp / compressor.cpp / serialize.h):
 *   key   = 'C' | txid (32 bytes, little-endian) | VARINT(vout)
 *   value = XOR(obfuscate_key) of  VARINT(height*2 + coinbase) | VARINT(CompressAmount(sats)) | compressed script
 */
(function (root) {
  "use strict";

  /* ---------------------------------------------------------------- bytes */
  const hexToBytes = (hex) => {
    const h = String(hex).replace(/\s+/g, "").replace(/^0x/i, "").toLowerCase();
    if (h.length % 2 || /[^0-9a-f]/.test(h)) throw new Error("not valid hex (use 0-9 and a-f, two characters per byte)");
    const out = new Uint8Array(h.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  };
  const bytesToHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const reverse = (b) => Uint8Array.from(b).reverse();

  /* ---------------------------------------------------------------- VARINT
   * Bitcoin Core's internal VARINT, not the wire format's CompactSize.
   * MSB-first base-128. High bit 1 = "more bytes follow". Each continuation adds 1, so every number has
   * exactly one encoding (0x80 0x00 would otherwise also mean 0). BigInt so no value ever loses precision. */
  function readVarint(buf, pos) {
    let n = 0n;
    const steps = [];
    const start = pos;
    for (;;) {
      if (pos >= buf.length) throw new Error(`ran out of bytes while reading a VARINT that started at byte ${start}`);
      const b = buf[pos++];
      const more = (b & 0x80) !== 0;
      const before = n;
      n = (n << 7n) | BigInt(b & 0x7f);
      if (more) n += 1n;
      steps.push({ byte: b, low7: b & 0x7f, more, before, after: n });
      if (!more) return { value: n, start, end: pos, steps };
      if (steps.length > 10) throw new Error("VARINT is longer than 10 bytes; these bytes are not a coin record");
    }
  }

  function writeVarint(n) {
    n = BigInt(n);
    if (n < 0n) throw new Error("VARINT cannot be negative");
    const tmp = [];
    for (let len = 0; ; len++) {
      tmp.push(Number(n & 0x7fn) | (len ? 0x80 : 0x00));
      if (n <= 0x7fn) break;
      n = (n >> 7n) - 1n;
    }
    return Uint8Array.from(tmp.reverse());
  }

  /* ---------------------------------------------------------------- amounts (compressor.cpp) */
  function compressAmount(sats) {
    let n = BigInt(sats);
    if (n === 0n) return 0n;
    let e = 0n;
    while (n % 10n === 0n && e < 9n) { n /= 10n; e++; }
    if (e < 9n) {
      const d = n % 10n;
      n /= 10n;
      return 1n + (n * 9n + d - 1n) * 10n + e;
    }
    return 1n + (n - 1n) * 10n + 9n;
  }

  function decompressAmount(x) {
    x = BigInt(x);
    if (x === 0n) return { sats: 0n, trace: { zero: true } };
    const t = { x };
    x -= 1n;
    const e = x % 10n;
    x /= 10n;
    t.e = e; t.rest = x;
    let n;
    if (e < 9n) {
      const d = (x % 9n) + 1n;
      x /= 9n;
      n = x * 10n + d;
      t.d = d; t.head = x;
    } else {
      n = x + 1n;
    }
    t.n = n;
    return { sats: n * 10n ** e, trace: t };
  }

  /* ---------------------------------------------------------------- XOR obfuscation */
  function xorBytes(value, key) {
    if (!key || !key.length) return Uint8Array.from(value);
    return value.map((b, i) => b ^ key[i % key.length]);
  }

  /* ---------------------------------------------------------------- SHA-256 (sync, for base58check) */
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256(msg) {
    const len = msg.length, bitLen = len * 8;
    const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
    padded.set(msg); padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
    dv.setUint32(padded.length - 4, bitLen >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    H.forEach((v, i) => odv.setUint32(i * 4, v));
    return out;
  }
  const sha256d = (b) => sha256(sha256(b));

  /* ---------------------------------------------------------------- base58check */
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  function base58check(version, payload) {
    const data = concat([version], payload);
    const checksum = sha256d(data).slice(0, 4);
    const full = concat(data, checksum);
    let n = BigInt("0x" + (bytesToHex(full) || "0"));
    let out = "";
    while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
    let pad = 0;
    while (pad < full.length && full[pad] === 0) pad++;
    return { address: "1".repeat(pad) + out, version, payload, checksum };
  }
  function base58checkDecode(s) {
    let n = 0n;
    for (const ch of s) {
      const i = B58.indexOf(ch);
      if (i < 0) throw new Error(`"${ch}" is not a base58 character`);
      n = n * 58n + BigInt(i);
    }
    let hex = n.toString(16);
    if (hex.length % 2) hex = "0" + hex;
    let pad = 0;
    while (s[pad] === "1") pad++;
    const full = concat(new Uint8Array(pad), n === 0n ? new Uint8Array(0) : hexToBytes(hex));
    if (full.length < 5) throw new Error("address too short");
    const data = full.slice(0, -4), check = full.slice(-4);
    if (bytesToHex(sha256d(data).slice(0, 4)) !== bytesToHex(check)) throw new Error("checksum doesn't match: there's a typo in the address");
    return { version: data[0], payload: data.slice(1) };
  }

  /* ---------------------------------------------------------------- bech32 / bech32m (BIP173, BIP350) */
  const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  function polymod(values) {
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const top = chk >>> 25;
      chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
      for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk = (chk ^ GEN[i]) >>> 0;
    }
    return chk;
  }
  const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  function convertBits(data, from, to, pad) {
    let acc = 0, bits = 0;
    const out = [], maxv = (1 << to) - 1;
    for (const v of data) {
      acc = (acc << from) | v; bits += from;
      while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
    }
    if (pad) { if (bits) out.push((acc << (to - bits)) & maxv); }
    else if (bits >= from || ((acc << (to - bits)) & maxv)) throw new Error("invalid padding in address");
    return out;
  }
  function segwitAddress(witver, prog, hrp = "bc") {
    const groups = convertBits(prog, 8, 5, true);
    const data = [witver, ...groups];
    const constant = witver === 0 ? 1 : 0x2bc830a3;
    const pm = (polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ constant) >>> 0;
    const checksum = [0, 1, 2, 3, 4, 5].map((i) => (pm >>> (5 * (5 - i))) & 31);
    return {
      address: hrp + "1" + [...data, ...checksum].map((d) => BECH32[d]).join(""),
      hrp, witver, groups, checksum, variant: witver === 0 ? "bech32" : "bech32m",
    };
  }
  function segwitDecode(addr) {
    const s = addr.toLowerCase();
    const sep = s.lastIndexOf("1");
    if (sep < 1) throw new Error("not a bech32 address");
    const hrp = s.slice(0, sep);
    const data = [...s.slice(sep + 1)].map((c) => {
      const i = BECH32.indexOf(c);
      if (i < 0) throw new Error(`"${c}" is not a bech32 character`);
      return i;
    });
    if (data.length < 7) throw new Error("address too short");
    const pm = polymod([...hrpExpand(hrp), ...data]);
    const witver = data[0];
    if (pm !== (witver === 0 ? 1 : 0x2bc830a3)) throw new Error("checksum doesn't match: there's a typo in the address");
    const prog = Uint8Array.from(convertBits(data.slice(1, -6), 5, 8, false));
    return { hrp, witver, prog };
  }

  /* ---------------------------------------------------------------- secp256k1 point decompression (for P2PK) */
  const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
  function modpow(b, e, m) {
    let r = 1n; b %= m;
    while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; }
    return r;
  }
  function decompressPubkey(prefix, x) {
    const X = BigInt("0x" + bytesToHex(x));
    let y = modpow((X ** 3n + 7n) % P, (P + 1n) / 4n, P);
    if ((y * y) % P !== (X ** 3n + 7n) % P) return null; // x is not on the curve
    if ((y & 1n) !== BigInt(prefix & 1)) y = P - y;
    return concat([0x04], x, hexToBytes(y.toString(16).padStart(64, "0")));
  }

  /* ---------------------------------------------------------------- script compression (compressor.cpp) */
  const OP_DUP = 0x76, OP_HASH160 = 0xa9, OP_EQUALVERIFY = 0x88, OP_CHECKSIG = 0xac, OP_EQUAL = 0x87;

  function compressScript(script) {
    const s = script;
    if (s.length === 25 && s[0] === OP_DUP && s[1] === OP_HASH160 && s[2] === 20 && s[23] === OP_EQUALVERIFY && s[24] === OP_CHECKSIG)
      return concat([0x00], s.slice(3, 23));
    if (s.length === 23 && s[0] === OP_HASH160 && s[1] === 20 && s[22] === OP_EQUAL)
      return concat([0x01], s.slice(2, 22));
    if (s.length === 35 && s[0] === 33 && s[34] === OP_CHECKSIG && (s[1] === 2 || s[1] === 3))
      return concat([s[1]], s.slice(2, 34));
    if (s.length === 67 && s[0] === 65 && s[66] === OP_CHECKSIG && s[1] === 4)
      return concat([0x04 | (s[65] & 1)], s.slice(2, 34));
    return concat(writeVarint(s.length + 6), s); // 6 special codes come first, so raw sizes are shifted by 6
  }

  function scriptFromAddress(input) {
    const a = input.trim();
    if (/^(04[0-9a-f]{128}|0[23][0-9a-f]{64})$/i.test(a)) { // a raw public key: pay-to-pubkey
      const pk = hexToBytes(a);
      return concat([pk.length], pk, [OP_CHECKSIG]);
    }
    if (/^bc1/i.test(a)) {
      const { hrp, witver, prog } = segwitDecode(a);
      if (hrp !== "bc") throw new Error("only mainnet (bc1…) addresses");
      return concat([witver ? 0x50 + witver : 0x00, prog.length], prog);
    }
    const { version, payload } = base58checkDecode(a);
    if (payload.length !== 20) throw new Error("expected a 20-byte hash inside the address");
    if (version === 0x00) return concat([OP_DUP, OP_HASH160, 20], payload, [OP_EQUALVERIFY, OP_CHECKSIG]);
    if (version === 0x05) return concat([OP_HASH160, 20], payload, [OP_EQUAL]);
    throw new Error(`version byte 0x${version.toString(16)} isn't a mainnet address`);
  }

  /* Decode a compressed script starting at pos. Returns everything the lab needs to explain it. */
  function decodeScript(buf, pos) {
    const size = readVarint(buf, pos);
    const nsize = Number(size.value);
    const p = size.end;
    const take = (n) => {
      if (p + n > buf.length) throw new Error(`script needs ${n} bytes but only ${buf.length - p} are left`);
      return buf.slice(p, p + n);
    };
    const r = { size, nsize, payloadStart: p };
    if (nsize === 0) {
      const h = take(20);
      return { ...r, payloadEnd: p + 20, type: "p2pkh", payload: h, enc: base58check(0x00, h) };
    }
    if (nsize === 1) {
      const h = take(20);
      return { ...r, payloadEnd: p + 20, type: "p2sh", payload: h, enc: base58check(0x05, h) };
    }
    if (nsize >= 2 && nsize <= 5) {
      const x = take(32);
      const prefix = nsize <= 3 ? nsize : nsize - 2;
      const full = nsize <= 3 ? concat([prefix], x) : decompressPubkey(prefix, x);
      return { ...r, payloadEnd: p + 32, type: "p2pk", payload: x, prefix, pubkey: full, uncompressed: nsize >= 4 };
    }
    const len = nsize - 6;
    const script = take(len);
    const out = { ...r, payloadEnd: p + len, payload: script, raw: true };
    if (len === 22 && script[0] === 0x00 && script[1] === 0x14) return { ...out, type: "p2wpkh", enc: segwitAddress(0, script.slice(2)) };
    if (len === 34 && script[0] === 0x00 && script[1] === 0x20) return { ...out, type: "p2wsh", enc: segwitAddress(0, script.slice(2)) };
    if (len === 34 && script[0] === 0x51 && script[1] === 0x20) return { ...out, type: "p2tr", enc: segwitAddress(1, script.slice(2)) };
    if (len && script[len - 1] === 0xae) return { ...out, type: "multisig" };
    return { ...out, type: "nonstandard" };
  }

  /* ---------------------------------------------------------------- whole records */
  function encodeCoin({ txid, vout, height, coinbase, sats, script }, obf) {
    const t = hexToBytes(txid);
    if (t.length !== 32) throw new Error("a txid is 32 bytes (64 hex characters)");
    const key = concat([0x43], reverse(t), writeVarint(vout));
    const plain = concat(
      writeVarint(BigInt(height) * 2n + (coinbase ? 1n : 0n)),
      writeVarint(compressAmount(sats)),
      compressScript(script));
    return { key, plain, value: xorBytes(plain, obf) };
  }

  function decodeCoin(key, value, obf) {
    if (key.length < 34) throw new Error(`a coin key is at least 34 bytes ('C' + 32-byte txid + vout); this one is ${key.length}`);
    if (key[0] !== 0x43) throw new Error(`a coin key starts with 0x43 ('C'); this one starts with 0x${key[0].toString(16).padStart(2, "0")}`);
    const txidLE = key.slice(1, 33);
    const vout = readVarint(key, 33);
    if (vout.end !== key.length) throw new Error(`${key.length - vout.end} extra byte(s) after the vout in the key`);
    const plain = xorBytes(value, obf);
    const code = readVarint(plain, 0);
    const amount = readVarint(plain, code.end);
    const amt = decompressAmount(amount.value);
    const script = decodeScript(plain, amount.end);
    return {
      key, value, obf, plain,
      txidLE, txid: bytesToHex(reverse(txidLE)),
      vout, code, height: code.value >> 1n, coinbase: (code.value & 1n) === 1n,
      amount, amt, sats: amt.sats,
      script, extra: plain.length - script.payloadEnd,
    };
  }

  const api = {
    hexToBytes, bytesToHex, concat, reverse,
    readVarint, writeVarint, compressAmount, decompressAmount, xorBytes,
    sha256, sha256d, base58check, base58checkDecode, segwitAddress, segwitDecode,
    decompressPubkey, compressScript, scriptFromAddress, decodeScript, encodeCoin, decodeCoin,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.UTXO = api;
})(typeof window !== "undefined" ? window : globalThis);
