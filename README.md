# Bitcoin P2P Topology & UTXO Set

Where the Bitcoin nodes that accept incoming connections are, how they connect, how a transaction spreads between them, and what Bitcoin Core's UTXO set looks like once you decode it.

**Live:** https://sunny-dubey.github.io/bitcoin-p2p-topology-utxo-set/

It started with one question: *what is this 19 GB folder on my Mac?*

---

## Contents

1. [The 19 GB folder](#1-the-19-gb-folder)
2. [Why my Mac wasn't a node that gives back](#2-why-my-mac-wasnt-a-node-that-gives-back)
3. [What LevelDB looks like inside, and why Bitcoin Core encodes it](#3-what-leveldb-looks-like-inside-and-why-bitcoin-core-encodes-it)
4. [Decoding the chainstate](#4-decoding-the-chainstate)
5. [Decoding the block index](#5-decoding-the-block-index)
6. [A one-block puzzle](#6-a-one-block-puzzle)
7. ["Can it be real time?"](#7-can-it-be-real-time)
8. [How nodes find each other, and the map](#8-how-nodes-find-each-other-and-the-map)
9. [The gossip protocol](#9-the-gossip-protocol)
10. [What's on the page](#10-whats-on-the-page)
11. [Things that went wrong on the way](#11-things-that-went-wrong-on-the-way)
12. [Run it yourself](#12-run-it-yourself)

---

## 1. The 19 GB folder

In late November 2026 I installed Bitcoin Core v32.1.0 on my MacBook. I didn't set out to run a permanent node, because a useful node has to stay on all the time. I wanted to find out two things: whether my machine had the compute and disk for it, and how Bitcoin Core downloads and verifies the chain.

| | |
|---|---|
| Started | 29 Nov 2026, 16:53 UTC |
| Initial sync finished | 1 Dec 2026, 08:10 UTC: **~39 hours** to download and verify every block since 2009 |
| Stopped | 4 Dec 2026, 17:14 UTC, at block **978,770** |
| Mode | pruned: keep only ~1.9 GB of recent blocks (`prune=1907`) |

Then I deleted the app. The disk still had 19 GB in use, because deleting a macOS app doesn't delete its data folder:

```
~/Library/Application Support/Bitcoin/      19 GB
├── chainstate/    17 GB   LevelDB: every unspent output (UTXO) in existence
├── blocks/         2 GB   the newest ~1,000 raw blocks + blocks/index (LevelDB)
├── debug.log     228 MB   the node's own log
├── peers.dat     2.7 MB   addresses of other nodes
└── wallets/
```

What was left was the node's working memory, in a binary format nothing on my Mac could open. This project is what came out of reading it.

---

## 2. Why my Mac wasn't a node that gives back

macOS can run a full node, and mine was one: it downloaded every block since 2009 and checked every signature and rule, trusting nobody. What it couldn't do was **serve** other nodes. The node's own `debug.log` shows why.

| Reason | Evidence | Why it matters |
|---|---|---|
| **No one could connect in** | Listening on port 8333, yet in five days: 1,660 outgoing full-relay connections, 378 block-relay-only, **0 incoming** | A home router drops unsolicited incoming connections (NAT) unless the port is forwarded, and many ISPs use carrier-grade NAT, where forwarding is impossible. A node that only dials out takes from the network without serving it |
| **Pruned** | `prune=1907` | The full chain is 700+ GB. A pruned node verifies everything once, then deletes old blocks, so it can't help a new node sync from 2009. It advertises itself as `NODE_NETWORK_LIMITED` |
| **A laptop isn't a server** | sleep, changing Wi-Fi, a ~39-hour sync | Nodes help most when they're up 24/7 at a stable address |

**In short:** the machine could do the work (a full download and verification in ~39 hours), but serving the network needs a machine that stays on and accepts connections.

---

## 3. What LevelDB looks like inside, and why Bitcoin Core encodes it

### On disk
```
chainstate/                      17 GB
├── 1,220 × NNNNNN.ldb           sorted, immutable tables (the data)
├── NNNNNN.log                   recent writes, not yet sorted into a table
├── MANIFEST-NNNNNN              which .ldb files make up the database
├── CURRENT                      points to the active MANIFEST
└── LOCK                         only one process may open it
```

### Logically: one sorted list of key → value, both raw bytes
```
key (hex)                                       value (hex)
0e00 6f6266757363617465 5f6b6579            →  08 8cafd9262de42344     obfuscate_key
42                                          →  <32-byte block hash>    B: best block
43 0000…  (txid bytes) 00                   →  <scrambled bytes>       C: one unspent output
43 0000…               01                   →  <scrambled bytes>
…  161,984,764 'C' entries, ordered by raw bytes: 0x0e < 'B' (0x42) < 'C' (0x43)
```
LevelDB has no columns or types. Every field below is packing that Bitcoin Core does itself.

### One entry, byte by byte (sample #4 on the page)
```
KEY    43 | 005c55f1…16907825 | 01
       C  | txid, reversed    | vout = 1

VALUE  7a13fba99be323c97ed74e89566b8c3f6abac4f29b683777f5ad54     as stored
   XOR 8cafd9262de42344 8cafd9262de42344 …                         obfuscation key, repeated
     = f6bc22 | 8fb607 | 00 | 8df27897af7b8faf7be6151dd4b68c143379028d
       │        │        │    └ 20-byte public-key hash → 1DwYkEWpunJuVKDQ5K4kxsJGXrTAnCCz5G
       │        │        └ script type 0 = P2PKH
       │        └ VARINT 269,191 → decompressed → 29,911 sat (0.00029911 BTC)
       └ VARINT 1,957,538 = height 978,769 × 2 + coinbase 0
```

### Why Bitcoin Core encodes it
| Step | Applied to | Why |
|---|---|---|
| XOR with an 8-byte key | every value | stops antivirus programs matching malware byte patterns and quarantining the files (v0.12) |
| VARINT (base-128) | vout, height, amount, script size | small numbers: 1–3 bytes, not 8 |
| height × 2 + coinbase | first value field | coinbase outputs can't be spent for 100 blocks; one number holds both |
| Amount compression | satoshis | round amounts (0.1 BTC) shrink to 1–2 bytes |
| Script compression | output script | P2PKH / P2SH / P2PK become a 1-byte type code + 20 or 32 bytes |
| One key per output (v0.15) | whole set | spending one output deletes one key |

Result: about 162 million entries stay small, so more of them fit in the RAM cache (`dbcache`), which makes block validation faster. Never open the live folder: LevelDB allows one process, and opening it can rewrite files. Work on a copy (`cp -c` on macOS is instant).

---

## 4. Decoding the chainstate

I scanned every key in the 17 GB folder. There are only three kinds:

| Key | Count | Meaning |
|---|---|---|
| `0x0e 0x00 "obfuscate_key"` | 1 | an 8-byte XOR key that scrambles every value |
| `B` | 1 | hash of the block this UTXO set is valid for |
| `C` + txid + vout | 161,984,764 | **one unspent output each** |

One entry, laid out:

```
key   = 'C' | txid (32 bytes, byte order reversed) | VARINT(vout)
value = XOR with the 8-byte key, then:
          VARINT(height × 2 + coinbase)     block height and a coinbase flag in one number
          VARINT(compressed amount)         satoshis, trailing zeros squeezed out
          compressed script                 type code + hash/key, or the raw script
```

A real entry from block 978,769 (sample #4 on the page), decoded by [`decoder/decode_chainstate.py`](decoder/decode_chainstate.py):

| Field | Value |
|---|---|
| txid | `25789016059a20a438daa470b065f7223efa24e2bff55d6ac9400397f1555c00` |
| vout | 1 |
| height | 978,769 |
| coinbase | no |
| amount | 0.00029911 BTC |
| type | P2PKH |
| address | `1DwYkEWpunJuVKDQ5K4kxsJGXrTAnCCz5G` |

Some patterns that only show up once you read the raw data:

- **Entries come out sorted by raw bytes.** Because txids are stored reversed, the ones that *end* in `00000000` on screen start with zero bytes on disk and come out first.
- **Much of it isn't money anyone will spend.** The first rows are 330-satoshi outputs (the P2WSH dust minimum) whose "addresses" carry data instead of keys, with long runs of `qqqq…`. Every full node keeps outputs like these forever, which is part of why the chainstate is 17 GB.
- **What the chainstate does *not* hold:** spent outputs, history, senders, timestamps, fees, signatures or balances. It answers one question fast: *does this output exist and is it unspent?*

The page's **Chainstate analyzer** does the same decoding in the browser on five real entries, colour-coding every byte range.

---

## 5. Decoding the block index

`blocks/index/` is a second LevelDB. It isn't obfuscated, and it keeps one record per block ever mined, even after pruning has deleted the block itself:

```
key   = 'b' | block hash (32 bytes, reversed)
value = VARINT version | VARINT height | VARINT status | VARINT n_tx
        [VARINT file | VARINT data_pos | VARINT undo_pos]   only if still on disk
        80-byte block header: version, prev_hash, merkle_root, time, bits, nonce
```

[`decoder/decode_block_index.py`](decoder/decode_block_index.py) decodes all **978,771** entries in about 2.4 seconds, follows the `prev_hash` links from the tip back to genesis to find the main chain, and writes a SQLite database. To check it, I compared the results with known history:

| Height | Date (UTC) | Event |
|---|---|---|
| 0 | 2009-01-03 | Genesis block |
| 170 | 2009-01-12 | First person-to-person transaction (Satoshi → Hal Finney) |
| 210,000 / 420,000 / 630,000 / 840,000 | 2012 / 2016 / 2020 / 2024 | Halvings |
| 481,824 | 2017-08-24 | SegWit activates |
| 709,632 | 2021-11-14 | Taproot activates |
| 978,770 | 2026-12-04 | My node's last block, same hash as `debug.log` |

Adding up `n_tx` across the main chain gives **1,491,400,221 transactions**, exactly the `tx=` figure my node logged. The block dates also feed the "By year created" chart.

---

## 6. A one-block puzzle

The chainstate's `B` marker says the UTXO set is valid for block **978,770**. But when I looked for outputs created in 978,770, there were none. The newest outputs are from **978,769**.

| Check | Result |
|---|---|
| Coinbase txid of block 978,770, parsed from the raw block file | **absent** from the chainstate |
| Coinbase txid of block 978,769 | present |
| A second, independent tool (bitcoin-utxo-dump) | same: newest height 978,769 |

The likeliest cause: one early scan opened the live chainstate folder directly instead of a copy, which can change what's on disk. Whatever the cause, the page states the true range: **"through block 978,769"**.

---

## 7. "Can it be real time?"

I wanted a live map that tracks Bitcoin. That forced a precise question: **what can be tracked?**

| Question | Answer |
|---|---|
| Can a map show where a transaction came from? | **No.** A transaction carries no IP address and no location |
| What does a node know? | Which of its *own* peers handed it each transaction or block first, and nothing beyond that |
| Can timing reveal the sender? | Bitcoin Core delays each announcement by a random amount, about 2 s on average to outbound peers and 5 s to inbound, precisely so nobody can trace a transaction back by timing |
| What *can* be mapped live? | The nodes themselves: anyone can find every node that accepts connections, by asking nodes for the addresses they know |

So the map tracks **reachable nodes**, refreshed every hour, and the gossip section explains, with a simulation, why transactions can't be traced.

A second constraint: GitHub won't host a 17 GB database, and a public website can't read anyone's local node. So the chainstate became a **fixed snapshot**, summarised into an 8 KB JSON file, and only the node data refreshes.

---

## 8. How nodes find each other, and the map

There's no central server. A new node bootstraps like this:

| Step | Mechanism |
|---|---|
| 1 | **DNS seeds:** hostnames run by long-time developers that return IPs of online nodes |
| 2 | **Address gossip:** connected nodes exchange `addr` messages, and a node can ask for more with `getaddr` |
| 3 | **`peers.dat`:** everything heard is saved, so the next start skips the seeds |
| 4 | **Choosing peers:** 8 outgoing full-relay plus 2 block-relay-only connections, spread across different network ranges so no single operator can surround the node. Up to 200 total by default (`net.h`) |

The [Bitnodes](https://bitnodes.io) crawler repeats step 2 at scale: it connects to every node it can reach, asks each one for addresses, follows them, and publishes a snapshot of every node that answered.

```
Bitnodes snapshot API (~22k reachable nodes)
        │  GitHub Actions, every hour
        ▼
scripts/fetch_nodes.py
        ├─ classify the address: IPv4 / IPv6 / Tor (.onion) / I2P
        ├─ geolocate IPs offline with DB-IP Lite: no IP is sent anywhere
        └─ aggregate by location, drop the IPs
        ▼
web/data/nodes.json → GitHub Pages → the map
```

What one snapshot (5 Dec 2026) showed:

| | |
|---|---|
| Reachable nodes | ~22,000 |
| On Tor or I2P | ~72%: these have no IP, so they can't be placed on a map |
| Biggest clusters | Falkenstein, Frankfurt, Helsinki: all Hetzner data centres |
| Full history vs pruned | ~19,600 vs ~2,500 |

**What the map does not claim:** public snapshots carry no per-node traffic, so the map shows where nodes *concentrate*, not which ones are "most active". (The snapshot's "connected since" field turned out to be the crawler's own connection time, so it isn't node uptime either.)

---

## 9. The gossip protocol

A transaction spreads hop by hop, and each hop uses three messages:

| # | Direction | Message | Carries |
|---|---|---|---|
| 1 | A → B | `inv(wtxid)` | the transaction's hash only |
| 2 | B → A | `getdata(wtxid)` | a request, sent only if B hasn't seen it |
| 3 | A → B | `tx` | the full transaction |
| 4 | B | validate | consensus rules + relay policy; dropped if it fails |
| 5 | B → its peers | `inv(wtxid)` | skips peers that already have it |

The sender's IP address appears in none of these messages. B knows only A's IP, from the TCP connection itself.

The page simulates this on 42 nodes. With random delays **off**, arrival times form a clean ripple outward from the origin, and an observer could point at the source. With delays **on**, Bitcoin Core's default, the ripple turns to noise. That's the privacy mechanism, made visible.

---

## 10. What's on the page

| Section | Shows | Source | Updates |
|---|---|---|---|
| Node density by geo-IP | reachable nodes as bubbles that split as you zoom, plus the top 10 clusters | Bitnodes + DB-IP Lite | hourly |
| How nodes connect | nodes by network: Tor, IPv4, I2P, IPv6 | Bitnodes; limits from Bitcoin Core `net.h` | hourly |
| Gossip protocol | message table + simulation | P2P protocol reference | live in the browser |
| Chainstate visualizer | analyzer, script types, output sizes, year created, encoding tables | Bitcoin Core `chainstate` | fixed snapshot, block 978,769 |

Light and dark mode are available; your choice is remembered.

---

## 11. Things that went wrong on the way

| Problem | Cause | Fix |
|---|---|---|
| `plyvel` (Python's LevelDB binding) crashed on import | Homebrew's LevelDB is built without C++ RTTI | Build plyvel from source with `-fno-rtti` |
| Flag keys in the block index decoded with a stray byte | the flag name is length-prefixed | skip the length byte |
| An "uptime" leaderboard was meaningless | Bitnodes' "connected since" is the crawler's connection time | replaced it with full-vs-pruned |
| `.gitignore` hid the website's data | `data/` also matched `web/data/` | anchor it: `/data/` |
| Visitors saw old CSS after a deploy | browser caching | the deploy stamps each asset URL with the commit hash |
| Bitcoin orange failed the chart-colour check on dark | too light for a data series | orange stays a brand colour; charts use a validated blue/orange pair |
| Newest outputs one block behind the `B` marker | see [§6](#6-a-one-block-puzzle) | the page states the true range |

---

## 12. Run it yourself

**Just the page:**

```bash
cd web && python3 -m http.server 8765    # http://localhost:8765
```

**Rebuild the chainstate summary from your own Bitcoin Core folder** (quit Bitcoin Core first):

```bash
brew install leveldb
python3 -m venv .venv
CFLAGS="-I/opt/homebrew/include -fno-rtti" CXXFLAGS="-I/opt/homebrew/include -fno-rtti" \
LDFLAGS="-L/opt/homebrew/lib" .venv/bin/pip install --no-binary plyvel -r requirements.txt

BTC=~/Library/Application\ Support/Bitcoin
mkdir -p data && cp -c -R "$BTC/blocks/index" data/blockindex-copy && rm data/blockindex-copy/LOCK
.venv/bin/python decoder/decode_block_index.py data/blockindex-copy data/chain.db
.venv/bin/python scripts/build_chainstate.py "$BTC/chainstate"   # clones it itself, ~1 min
```

I did this on macOS, where Bitcoin Core's data directory is `~/Library/Application Support/Bitcoin`. Bitcoin Core keeps the same folder on Windows and Linux too, in its default data directory there.

### Repo layout

```
decoder/decode_chainstate.py     chainstate LevelDB → readable UTXO rows
decoder/decode_block_index.py    blocks/index LevelDB → SQLite
scripts/build_chainstate.py      UTXO set → web/data/chainstate.json
scripts/fetch_nodes.py           Bitnodes + DB-IP → web/data/nodes.json
web/                             the static page (D3, no build step)
.github/workflows/pages.yml      hourly rebuild and deploy to GitHub Pages
```

### Not in the repo

The 17 GB chainstate, raw node data and `wallet.dat`. Only small summaries are committed.

### Sources

[Bitnodes](https://bitnodes.io/api/) · [DB-IP Lite](https://db-ip.com/db/lite.php) (IP geolocation by DB-IP, CC BY 4.0) · [Natural Earth](https://www.naturalearthdata.com) · [Bitcoin Core](https://bitcoincore.org) · [P2P protocol reference](https://developer.bitcoin.org/reference/p2p_networking.html)
