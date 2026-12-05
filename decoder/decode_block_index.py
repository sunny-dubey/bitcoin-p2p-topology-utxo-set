#!/usr/bin/env python3
"""
Decode Bitcoin Core's block index (blocks/index, LevelDB) into SQLite.

Usage:
    python decoder/decode_block_index.py data/blockindex-copy data/chain.db

Work on a COPY (`cp -c -R .../blocks/index data/blockindex-copy` and delete
its LOCK file). LevelDB is single-process: bitcoind must not have it open.

Key layout (src/node/blockstorage.cpp, src/chain.h):
  'b' + block hash (32B, little-endian)  -> CDiskBlockIndex   (one per block)
  'f' + int32 file number                -> CBlockFileInfo    (per blk*.dat)
  'l'                                    -> int32 last block file
  'F' + name                             -> flag ('1'/'0'), e.g. prunedblockfiles
  'R'                                    -> reindex in progress

CDiskBlockIndex value (NOT obfuscated, unlike chainstate):
  VARINT  client version (legacy, ignored)
  VARINT  height
  VARINT  status bits (validity level + HAVE_DATA/HAVE_UNDO + FAILED flags)
  VARINT  number of transactions
  VARINT  file number   if HAVE_DATA or HAVE_UNDO
  VARINT  data offset   if HAVE_DATA
  VARINT  undo offset   if HAVE_UNDO
  80-byte block header: version i32, prev hash, merkle root, time u32,
                        bits u32, nonce u32   (all little-endian)
"""
import argparse
import os
import sqlite3
import struct
import sys
import time

import plyvel

BLOCK_VALID_MASK = 0x07     # 1 tree .. 5 scripts
BLOCK_HAVE_DATA = 0x08
BLOCK_HAVE_UNDO = 0x10
BLOCK_FAILED_MASK = 0x20 | 0x40

# difficulty 1 target (nBits 0x1d00ffff)
DIFF1_TARGET = 0xFFFF * 2 ** (8 * (0x1D - 3))


def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    """Bitcoin Core internal VARINT (same as in the chainstate decoder)."""
    n = 0
    while True:
        b = buf[pos]
        pos += 1
        n = (n << 7) | (b & 0x7F)
        if b & 0x80:
            n += 1
        else:
            return n, pos


def bits_to_target(bits: int) -> int:
    exp, mant = bits >> 24, bits & 0x007FFFFF
    return mant * 2 ** (8 * (exp - 3)) if exp > 3 else mant >> (8 * (3 - exp))


def decode_entry(key: bytes, val: bytes) -> tuple:
    block_hash = key[1:33][::-1].hex()
    pos = 0
    _client_ver, pos = read_varint(val, pos)
    height, pos = read_varint(val, pos)
    status, pos = read_varint(val, pos)
    n_tx, pos = read_varint(val, pos)
    file_no = data_pos = undo_pos = None
    if status & (BLOCK_HAVE_DATA | BLOCK_HAVE_UNDO):
        file_no, pos = read_varint(val, pos)
    if status & BLOCK_HAVE_DATA:
        data_pos, pos = read_varint(val, pos)
    if status & BLOCK_HAVE_UNDO:
        undo_pos, pos = read_varint(val, pos)

    hdr = val[pos:pos + 80]
    version, = struct.unpack_from("<i", hdr, 0)
    prev_hash = hdr[4:36][::-1].hex()
    merkle = hdr[36:68][::-1].hex()
    ntime, bits, nonce = struct.unpack_from("<III", hdr, 68)
    target = bits_to_target(bits)
    difficulty = DIFF1_TARGET / target if target else 0.0
    work = (1 << 256) // (target + 1)   # expected hashes to find this block

    return (block_hash, height, prev_hash, merkle, version, ntime, bits, nonce,
            difficulty, work, n_tx, status, file_no, data_pos, undo_pos)


SCHEMA = """
CREATE TABLE blocks (
    hash        TEXT PRIMARY KEY,
    height      INTEGER NOT NULL,
    prev_hash   TEXT,
    merkle_root TEXT,
    version     INTEGER,
    time        INTEGER,     -- unix seconds (miner-set, can be slightly off)
    bits        INTEGER,
    nonce       INTEGER,
    difficulty  REAL,
    chainwork   TEXT,        -- cumulative work, hex (main chain only)
    n_tx        INTEGER,
    status      INTEGER,
    file_no     INTEGER,     -- blk/rev file, NULL once pruned
    data_pos    INTEGER,
    undo_pos    INTEGER,
    in_main     INTEGER NOT NULL DEFAULT 0   -- 1 = main chain, 0 = stale fork / header-only
);
CREATE INDEX idx_blocks_height ON blocks(height);
CREATE INDEX idx_blocks_main_height ON blocks(in_main, height);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("index_dir", help="COPY of blocks/index")
    ap.add_argument("out_db", help="SQLite file to (re)create")
    args = ap.parse_args()

    t0 = time.time()
    db = plyvel.DB(args.index_dir, create_if_missing=False)

    rows = {}
    for k, v in db.iterator(prefix=b"b"):
        r = decode_entry(k, v)
        rows[r[0]] = r
    flags = {k[2:].decode(): v.decode() for k, v in db.iterator(prefix=b"F")}
    last_file = db.get(b"l")
    db.close()
    print(f"decoded {len(rows):,} block index entries in {time.time() - t0:.1f}s")

    # Tip = highest block that is fully validated and not marked failed.
    # Walk prev_hash links back to genesis to find the main chain.
    candidates = [r for r in rows.values()
                  if (r[11] & BLOCK_VALID_MASK) >= 3 and not r[11] & BLOCK_FAILED_MASK]
    tip = max(candidates, key=lambda r: (r[1], r[9]))
    main_chain = []
    h = tip[0]
    while h in rows:
        main_chain.append(h)
        h = rows[h][2]
    main_chain.reverse()
    main_set = set(main_chain)
    assert rows[main_chain[0]][1] == 0, "main chain did not reach genesis"

    # cumulative chainwork along the main chain
    chainwork = {}
    acc = 0
    for h in main_chain:
        acc += rows[h][9]
        chainwork[h] = acc

    if os.path.exists(args.out_db):
        os.remove(args.out_db)
    con = sqlite3.connect(args.out_db)
    con.executescript(SCHEMA)
    con.executemany(
        "INSERT INTO blocks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ((r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8],
          format(chainwork[r[0]], "x") if r[0] in chainwork else None,
          r[10], r[11], r[12], r[13], r[14], 1 if r[0] in main_set else 0)
         for r in rows.values()))
    meta = {
        "tip_hash": tip[0],
        "tip_height": str(tip[1]),
        "decoded_at": str(int(time.time())),
        "last_block_file": str(struct.unpack("<i", last_file)[0]) if last_file else "",
        **{f"flag_{k}": v for k, v in flags.items()},
    }
    con.executemany("INSERT INTO meta VALUES (?,?)", meta.items())
    con.commit()

    stale = len(rows) - len(main_chain)
    with_data = con.execute(
        "SELECT COUNT(*), MIN(height) FROM blocks WHERE in_main=1 AND data_pos IS NOT NULL"
    ).fetchone()
    con.close()

    print(f"main chain: {len(main_chain):,} blocks (0 .. {tip[1]:,}), tip {tip[0]}")
    print(f"stale/fork entries: {stale:,}")
    print(f"blocks still on disk (not pruned): {with_data[0]:,} (from height {with_data[1]:,})")
    print(f"flags: {flags}")
    print(f"wrote {args.out_db} in {time.time() - t0:.1f}s total")
    return 0


if __name__ == "__main__":
    sys.exit(main())
