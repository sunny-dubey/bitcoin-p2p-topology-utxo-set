#!/usr/bin/env python3
"""
Aggregate the decoded block index (data/chain.db) into a small daily
history file for the web dashboard: web/data/history.json (~300 KB).

chain.db is ~200 MB and stays local; only this summary is committed.

Usage:
    python scripts/build_history.py [data/chain.db] [web/data/history.json]
"""
import json
import sqlite3
import sys
import time

EVENTS = [  # height, label
    (0, "Genesis block"),
    (170, "First person-to-person tx"),
    (210_000, "1st halving"),
    (420_000, "2nd halving"),
    (481_824, "SegWit activates"),
    (630_000, "3rd halving"),
    (709_632, "Taproot activates"),
    (840_000, "4th halving"),
]


def main() -> int:
    src = sys.argv[1] if len(sys.argv) > 1 else "data/chain.db"
    out = sys.argv[2] if len(sys.argv) > 2 else "web/data/history.json"
    con = sqlite3.connect(src)

    rows = con.execute("""
        SELECT date(time, 'unixepoch')  AS day,
               COUNT(*)                 AS blocks,
               SUM(n_tx)                AS tx,
               MAX(difficulty)          AS difficulty,
               AVG(difficulty)          AS avg_difficulty,
               MAX(height)              AS last_height
        FROM blocks WHERE in_main = 1
        GROUP BY day ORDER BY day
    """).fetchall()

    days, blocks, tx, diff, hashrate, height = [], [], [], [], [], []
    for day, b, t, d, avg_d, h in rows:
        days.append(day)
        blocks.append(b)
        tx.append(t)
        diff.append(float(f"{d:.6g}"))
        # expected hashes per block = difficulty * 2^32  ->  hashes/s over the day
        hashrate.append(float(f"{b * avg_d * 2**32 / 86400:.4g}"))
        height.append(h)

    tip_h, tip_hash, tip_time = con.execute(
        "SELECT height, hash, time FROM blocks WHERE in_main=1 ORDER BY height DESC LIMIT 1"
    ).fetchone()
    events = []
    for h, label in EVENTS:
        r = con.execute("SELECT date(time,'unixepoch') FROM blocks WHERE in_main=1 AND height=?",
                        (h,)).fetchone()
        if r:
            events.append({"height": h, "day": r[0], "label": label})
    con.close()

    doc = {
        "generated_at": int(time.time()),
        "source": "Bitcoin Core block index (blocks/index LevelDB), decoded locally",
        "tip": {"height": tip_h, "hash": tip_hash, "time": tip_time},
        "total_tx": sum(tx),
        "events": events,
        "days": days, "blocks": blocks, "tx": tx,
        "difficulty": diff, "hashrate": hashrate, "height": height,
    }
    with open(out, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"wrote {out}: {len(days):,} days, tip {tip_h:,}, {sum(tx):,} txs")
    return 0


if __name__ == "__main__":
    sys.exit(main())
