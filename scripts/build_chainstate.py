#!/usr/bin/env python3
"""
Summarise the UTXO set into web/data/chainstate.json, reading Bitcoin Core's
chainstate LevelDB directly with decoder/decode_chainstate.py.

Where the chainstate is (Bitcoin Core data directory):
    macOS    ~/Library/Application Support/Bitcoin/chainstate
    Linux    ~/.bitcoin/chainstate
    Windows  %LOCALAPPDATA%\\Bitcoin\\chainstate   (before v28: %APPDATA%\\Bitcoin)

Quit Bitcoin Core first. The script never opens the folder you give it:
LevelDB allows one process at a time, so it makes N instant APFS clones
(`cp -c`, no extra disk space) under data/ and gives each worker process its
own clone and its own slice of the key space. On a filesystem without clones,
make one copy yourself and pass it with --workers 1.

Block dates (for "by year created") come from data/chain.db, built by
decoder/decode_block_index.py.

Usage:
    python scripts/build_chainstate.py <chainstate dir> [--chain-db data/chain.db]
                                       [--out web/data/chainstate.json] [--workers 10]
"""
import argparse
import bisect
import json
import multiprocessing as mp
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "decoder"))
from decode_chainstate import (COIN_PREFIX, OBFUSCATE_KEY_KEY, decompress_amount,  # noqa: E402
                               read_varint, script_type, unxor)

TYPES = ["p2tr", "p2wpkh", "p2pkh", "p2sh", "p2wsh", "p2ms", "non-standard", "p2pk"]
TYPE_LABEL = {
    "p2pkh": "P2PKH (legacy, 1…)",
    "p2sh": "P2SH (3…)",
    "p2wpkh": "P2WPKH (SegWit v0, bc1q…)",
    "p2wsh": "P2WSH (SegWit v0 script, bc1q…)",
    "p2tr": "P2TR (Taproot, bc1p…)",
    "p2pk": "P2PK (bare public key)",
    "p2ms": "P2MS (bare multisig)",
    "non-standard": "Non-standard script",
}
AMOUNT_EDGES = [1_000, 10_000, 100_000, 1_000_000, 10_000_000, 100_000_000, 1_000_000_000]
AMOUNT_LABELS = ["< 1,000 sat", "1k–10k sat", "10k–100k sat", "0.001–0.01 BTC",
                 "0.01–0.1 BTC", "0.1–1 BTC", "1–10 BTC", "≥ 10 BTC"]


def worker(job):
    """Scan keys 'C' + first-txid-byte in [lo, hi) of one clone; return partial aggregates."""
    path, lo, hi, year_of = job
    import plyvel
    db = plyvel.DB(path, create_if_missing=False)
    raw = db.get(OBFUSCATE_KEY_KEY)
    obf = raw[1:] if raw else b""          # first byte is the key's length
    start = COIN_PREFIX + bytes([lo])
    stop = COIN_PREFIX + bytes([hi]) if hi < 256 else b"D"
    by_type = {t: [0, 0] for t in TYPES}
    by_year = {}                           # (year, type) -> [count, satoshis]
    by_amount = [[0, 0] for _ in AMOUNT_LABELS]
    max_h = 0
    for _, v in db.iterator(start=start, stop=stop):
        v = unxor(v, obf)
        code, pos = read_varint(v, 0)      # height * 2 + coinbase
        amt_c, pos = read_varint(v, pos)   # compressed amount
        t = script_type(v, pos)
        h = code >> 1
        sat = decompress_amount(amt_c)
        bt = by_type[t]
        bt[0] += 1
        bt[1] += sat
        key = (year_of[h], t)
        by = by_year.get(key)
        if by is None:
            by_year[key] = [1, sat]
        else:
            by[0] += 1
            by[1] += sat
        ba = by_amount[bisect.bisect_right(AMOUNT_EDGES, sat)]
        ba[0] += 1
        ba[1] += sat
        if h > max_h:
            max_h = h
    db.close()
    return by_type, by_year, by_amount, max_h


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("chainstate")
    ap.add_argument("--chain-db", default=os.path.join(ROOT, "data", "chain.db"))
    ap.add_argument("--out", default=os.path.join(ROOT, "web", "data", "chainstate.json"))
    ap.add_argument("--workers", type=int, default=min(10, os.cpu_count() or 1))
    args = ap.parse_args()
    t0 = time.time()

    sq = sqlite3.connect(args.chain_db)
    rows = sq.execute("SELECT time, CAST(strftime('%Y', time, 'unixepoch') AS INTEGER) "
                      "FROM blocks WHERE in_main=1 ORDER BY height").fetchall()
    block_time = [t for t, _ in rows]
    year_of = [y for _, y in rows]
    tip, tip_time = sq.execute(
        "SELECT height, time FROM blocks WHERE in_main=1 ORDER BY height DESC LIMIT 1").fetchone()
    sq.close()

    clones, tmp = [], None
    if args.workers == 1:
        clones = [args.chainstate]
    else:
        os.makedirs(os.path.join(ROOT, "data"), exist_ok=True)
        tmp = tempfile.mkdtemp(prefix="chainstate-clones-", dir=os.path.join(ROOT, "data"))
    try:
        for i in range(args.workers if tmp else 0):
            dst = os.path.join(tmp, f"c{i}")
            subprocess.run(["cp", "-c", "-R", args.chainstate, dst], check=True)
            if os.path.exists(os.path.join(dst, "LOCK")):
                os.remove(os.path.join(dst, "LOCK"))
            clones.append(dst)
        edges = [round(i * 256 / len(clones)) for i in range(len(clones) + 1)]
        jobs = [(clones[i], edges[i], edges[i + 1], year_of) for i in range(len(clones))]
        with mp.get_context("spawn").Pool(len(clones)) as pool:
            parts = pool.map(worker, jobs)
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)

    by_type = {t: [0, 0] for t in TYPES}
    by_year, by_amount, max_h = {}, [[0, 0] for _ in AMOUNT_LABELS], 0
    for bt, by, ba, mh in parts:
        for t, (n, s) in bt.items():
            by_type[t][0] += n
            by_type[t][1] += s
        for k, (n, s) in by.items():
            acc = by_year.setdefault(k, [0, 0])
            acc[0] += n
            acc[1] += s
        for i, (n, s) in enumerate(ba):
            by_amount[i][0] += n
            by_amount[i][1] += s
        max_h = max(max_h, mh)
    total_n = sum(v[0] for v in by_type.values())
    total_sat = sum(v[1] for v in by_type.values())

    doc = {
        "generated_at": int(time.time()),
        "source": "Bitcoin Core chainstate (LevelDB), decoded with decoder/decode_chainstate.py; "
                  "block dates from blocks/index",
        # newest block that actually has outputs in the chainstate (the on-disk set can lag the B marker)
        "tip_height": max_h,
        "tip_time": block_time[max_h],
        "block_index_tip": tip,
        "utxos": total_n,
        "btc": total_sat / 1e8,
        "type_labels": TYPE_LABEL,
        "by_type": sorted(({"type": t, "n": n, "btc": s / 1e8} for t, (n, s) in by_type.items() if n),
                          key=lambda r: -r["n"]),
        "by_year_type": [{"year": y, "type": t, "n": n, "btc": s / 1e8}
                         for (y, t), (n, s) in sorted(by_year.items())],
        "by_amount": [{"label": AMOUNT_LABELS[i], "n": n, "btc": s / 1e8} for i, (n, s) in enumerate(by_amount)],
    }
    with open(args.out, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"wrote {args.out}: {total_n:,} UTXOs, {total_sat / 1e8:,.8f} BTC, through block {max_h:,} "
          f"(block index tip {tip:,}), "
          f"{len(clones)} workers, {time.time() - t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
