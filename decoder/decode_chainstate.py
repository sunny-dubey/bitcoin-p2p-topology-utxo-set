#!/usr/bin/env python3
"""
Decode Bitcoin Core's chainstate (LevelDB UTXO set) into readable rows.

Usage:
    python decode_chainstate.py /path/to/COPY/of/chainstate [--limit 20]

Never point this at the live chainstate while Bitcoin Core (or any other
reader) has it open - LevelDB allows only one process, and opening it may
write new log/manifest files. Work on a copy (`cp -c` on APFS is instant).

On-disk format (Bitcoin Core >= 0.15):
  key   = b'C' + txid (32 bytes, little-endian) + VARINT(vout)
  value = XOR-obfuscated with an 8-byte key stored under b'\\x0e\\x00obfuscate_key'
          after un-XOR:  VARINT(height*2 + coinbase)
                         VARINT(compressed amount)
                         VARINT(nSize) + script data  (compressed script)
"""
import argparse
import hashlib
import sys

import plyvel

OBFUSCATE_KEY_KEY = b"\x0e\x00" + b"obfuscate_key"
COIN_PREFIX = b"C"


# ---------------------------------------------------------------- primitives

def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    """Bitcoin Core's *internal* VARINT (serialize.h), not the CompactSize
    used on the wire. MSB-first base-128; each continuation byte adds 1 so
    every number has exactly one encoding."""
    n = 0
    while True:
        b = buf[pos]
        pos += 1
        n = (n << 7) | (b & 0x7F)
        if b & 0x80:
            n += 1
        else:
            return n, pos


def decompress_amount(x: int) -> int:
    """Inverse of CompressAmount (compressor.cpp). Returns satoshis.
    Amounts with trailing zeros (very common: 0.1 BTC, 1 BTC...) shrink a lot."""
    if x == 0:
        return 0
    x -= 1
    e = x % 10          # number of trailing decimal zeros
    x //= 10
    if e < 9:
        d = (x % 9) + 1  # last non-zero digit
        x //= 9
        n = x * 10 + d
    else:
        n = x + 1
    return n * 10**e


def unxor(value: bytes, key: bytes) -> bytes:
    """XOR value with the repeating 8-byte obfuscation key (one big-int XOR, fast)."""
    if not key:
        return value
    n = len(value)
    pad = (key * (n // len(key) + 1))[:n]
    return (int.from_bytes(value, "big") ^ int.from_bytes(pad, "big")).to_bytes(n, "big")


def script_type(buf: bytes, pos: int) -> str:
    """Script type only (no address encoding): same categories as decode_script."""
    nsize, pos = read_varint(buf, pos)
    if nsize == 0:
        return "p2pkh"
    if nsize == 1:
        return "p2sh"
    if nsize <= 5:
        return "p2pk"
    n = nsize - 6
    if n == 22 and buf[pos] == 0x00 and buf[pos + 1] == 0x14:
        return "p2wpkh"
    if n == 34 and buf[pos + 1] == 0x20:
        if buf[pos] == 0x00:
            return "p2wsh"
        if buf[pos] == 0x51:
            return "p2tr"
    if n and buf[pos + n - 1] == 0xAE:      # ends in OP_CHECKMULTISIG
        return "p2ms"
    return "non-standard"


# ---------------------------------------------------------------- addresses

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def base58check(version: int, payload: bytes) -> str:
    data = bytes([version]) + payload
    data += hashlib.sha256(hashlib.sha256(data).digest()).digest()[:4]
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    pad = len(data) - len(data.lstrip(b"\0"))
    return "1" * pad + out


BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def _polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def segwit_address(witver: int, prog: bytes, hrp: str = "bc") -> str:
    # 8-bit -> 5-bit groups
    acc, bits, data = 0, 0, [witver]
    for b in prog:
        acc = (acc << 8) | b
        bits += 8
        while bits >= 5:
            bits -= 5
            data.append((acc >> bits) & 31)
    if bits:
        data.append((acc << (5 - bits)) & 31)
    const = 1 if witver == 0 else 0x2BC830A3  # bech32 vs bech32m (taproot)
    hrp_exp = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    pm = _polymod(hrp_exp + data + [0] * 6) ^ const
    checksum = [(pm >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(BECH32[d] for d in data + checksum)


# ---------------------------------------------------------------- scripts

def decode_script(buf: bytes, pos: int) -> tuple[str, str]:
    """Compressed script (compressor.cpp). Returns (type, address-or-info)."""
    nsize, pos = read_varint(buf, pos)
    if nsize == 0:   # P2PKH: 20-byte pubkey hash
        return "p2pkh", base58check(0x00, buf[pos:pos + 20])
    if nsize == 1:   # P2SH: 20-byte script hash
        return "p2sh", base58check(0x05, buf[pos:pos + 20])
    if nsize in (2, 3):  # P2PK, compressed pubkey (prefix 02/03 + x)
        return "p2pk", (bytes([nsize]) + buf[pos:pos + 32]).hex()[:20] + "..."
    if nsize in (4, 5):  # P2PK, uncompressed pubkey stored compressed
        return "p2pk", (bytes([nsize - 2]) + buf[pos:pos + 32]).hex()[:20] + "..."

    script = buf[pos:pos + nsize - 6]  # any other script, stored raw
    if len(script) == 22 and script[:2] == b"\x00\x14":
        return "p2wpkh", segwit_address(0, script[2:])
    if len(script) == 34 and script[:2] == b"\x00\x20":
        return "p2wsh", segwit_address(0, script[2:])
    if len(script) == 34 and script[:2] == b"\x51\x20":
        return "p2tr", segwit_address(1, script[2:])
    if script and script[-1] == 0xAE:
        return "p2ms", script.hex()[:20] + "..."
    return "non-standard", script.hex()[:20] + ("..." if len(script) > 10 else "")


# ---------------------------------------------------------------- main

def decode_coin(key: bytes, value: bytes, obf: bytes) -> dict:
    txid = key[1:33][::-1].hex()        # stored little-endian, shown big-endian
    vout, _ = read_varint(key, 33)

    v = unxor(value, obf)
    code, pos = read_varint(v, 0)
    amount_c, pos = read_varint(v, pos)
    stype, addr = decode_script(v, pos)

    return {
        "txid": txid,
        "vout": vout,
        "height": code >> 1,
        "coinbase": bool(code & 1),
        "btc": decompress_amount(amount_c) / 1e8,
        "type": stype,
        "address": addr,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("chainstate", help="path to a COPY of the chainstate dir")
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--raw", action="store_true", help="also print raw key/value hex")
    args = ap.parse_args()

    db = plyvel.DB(args.chainstate, create_if_missing=False)
    try:
        raw_obf = db.get(OBFUSCATE_KEY_KEY)
        obf = raw_obf[1:] if raw_obf else b""   # first byte is the key's length
        print(f"obfuscation key: {obf.hex() or '(none)'}\n")

        print(f"{'txid':<66} {'vout':>4} {'height':>7} {'cb':>2} "
              f"{'BTC':>14}  {'type':<11} address")
        print("-" * 150)
        for i, (k, v) in enumerate(db.iterator(prefix=COIN_PREFIX)):
            if i >= args.limit:
                break
            if args.raw:
                print(f"  raw key={k.hex()}\n  raw val={v.hex()}")
            c = decode_coin(k, v, obf)
            print(f"{c['txid']:<66} {c['vout']:>4} {c['height']:>7} "
                  f"{'Y' if c['coinbase'] else '':>2} {c['btc']:>14.8f}  "
                  f"{c['type']:<11} {c['address']}")
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
