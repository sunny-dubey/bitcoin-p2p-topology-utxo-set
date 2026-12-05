#!/usr/bin/env python3
"""
Summarise the UTXO set (the contents of Bitcoin Core's chainstate LevelDB)
into web/data/chainstate.json for the chainstate visualizer.

Input: a CSV of every unspent output, produced from a COPY of chainstate by
bitcoin-utxo-dump (https://github.com/in3rsha/bitcoin-utxo-dump):
    bitcoin-utxo-dump -db <chainstate-copy> -f height,amount,type,address -o utxodump.csv
Columns: height (block that created the output), amount (satoshis),
type (script type), address.

Block dates come from data/chain.db (decoded block index), so outputs are
grouped by the exact UTC year of the block that created them.

Usage:
    python scripts/build_chainstate.py ~/utxodump.csv [data/chain.db] [web/data/chainstate.json]
Needs: pip install duckdb pandas
"""
import json
import sqlite3
import sys
import time

import duckdb
import pandas as pd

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
AMOUNT_BUCKETS = [  # [lo, hi) in satoshis, label
    (0, 1_000, "< 1,000 sat"),
    (1_000, 10_000, "1k–10k sat"),
    (10_000, 100_000, "10k–100k sat"),
    (100_000, 1_000_000, "0.001–0.01 BTC"),
    (1_000_000, 10_000_000, "0.01–0.1 BTC"),
    (10_000_000, 100_000_000, "0.1–1 BTC"),
    (100_000_000, 1_000_000_000, "1–10 BTC"),
    (1_000_000_000, 10**18, "≥ 10 BTC"),
]


def main() -> int:
    csv = sys.argv[1]
    chain_db = sys.argv[2] if len(sys.argv) > 2 else "data/chain.db"
    out = sys.argv[3] if len(sys.argv) > 3 else "web/data/chainstate.json"
    t0 = time.time()

    # height -> UTC year, from the decoded block index (main chain only)
    sq = sqlite3.connect(chain_db)
    heights = sq.execute(
        "SELECT height, CAST(strftime('%Y', time, 'unixepoch') AS INTEGER) FROM blocks WHERE in_main=1"
    ).fetchall()
    tip, tip_time = sq.execute(
        "SELECT height, time FROM blocks WHERE in_main=1 ORDER BY height DESC LIMIT 1").fetchone()
    sq.close()

    con = duckdb.connect()
    con.execute("PRAGMA threads=10")
    hdf = pd.DataFrame(heights, columns=["height", "year"])
    con.register("hdf", hdf)
    con.execute('CREATE TABLE h AS SELECT CAST(height AS INTEGER) AS height, CAST("year" AS INTEGER) AS "year" FROM hdf')

    con.execute(f"""
        CREATE TABLE u AS
        SELECT u.height, u.amount, u.type, h.year
        FROM read_csv('{csv}', header=true,
                      columns={{'height':'INTEGER','amount':'BIGINT','type':'VARCHAR','address':'VARCHAR'}}) u
        LEFT JOIN h USING (height)
    """)
    print(f"loaded in {time.time() - t0:.0f}s")

    total_n, total_sat, max_h, unmatched = con.execute(
        "SELECT COUNT(*), SUM(amount), MAX(height), COUNT(*) FILTER (WHERE year IS NULL) FROM u").fetchone()

    by_type = con.execute("""
        SELECT type, COUNT(*) n, SUM(amount) sat FROM u GROUP BY type ORDER BY n DESC""").fetchall()
    by_year_type = con.execute("""
        SELECT year, type, COUNT(*) n, SUM(amount) sat FROM u GROUP BY year, type ORDER BY year, type""").fetchall()
    cases = " ".join(f"WHEN amount >= {lo} AND amount < {hi} THEN {i}" for i, (lo, hi, _) in enumerate(AMOUNT_BUCKETS))
    by_amount = con.execute(f"""
        SELECT CASE {cases} END b, COUNT(*) n, SUM(amount) sat FROM u GROUP BY b ORDER BY b""").fetchall()
    common_amounts = con.execute("""
        SELECT amount, COUNT(*) n, mode(type) top_type FROM u GROUP BY amount ORDER BY n DESC LIMIT 10""").fetchall()
    con.close()

    doc = {
        "generated_at": int(time.time()),
        "source": "Bitcoin Core chainstate (LevelDB), exported with bitcoin-utxo-dump, block dates from blocks/index",
        "tip_height": max(tip, max_h),
        "tip_time": tip_time,
        "utxos": total_n,
        "btc": total_sat / 1e8,
        "unmatched_heights": unmatched,
        "type_labels": TYPE_LABEL,
        "by_type": [{"type": t, "n": n, "btc": s / 1e8} for t, n, s in by_type],
        "by_year_type": [{"year": y, "type": t, "n": n, "btc": s / 1e8} for y, t, n, s in by_year_type],
        "by_amount": [{"label": AMOUNT_BUCKETS[b][2], "n": n, "btc": s / 1e8} for b, n, s in by_amount],
        "common_amounts": [{"sat": a, "n": n, "type": t} for a, n, t in common_amounts],
    }
    with open(out, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"wrote {out}: {total_n:,} UTXOs, {total_sat / 1e8:,.8f} BTC, tip {doc['tip_height']:,}, "
          f"unmatched heights {unmatched}, {time.time() - t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
