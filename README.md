# Reachable Bitcoin Nodes Map

**Where the ~22,000 publicly reachable Bitcoin nodes run, mapped by IP geolocation and refreshed hourly. Alongside it: the live mempool and new blocks, and 17 years of chain history decoded straight out of Bitcoin Core's on-disk LevelDB.**

**Live:** https://sunny-dubey.github.io/bitcoin-reachable-nodes-map/

It started with one question: *"what is this 19 GB folder on my Mac?"*

---

## The story

On 29 November 2026 I installed Bitcoin Core (v32.1.0) on my MacBook. I wanted my machine to be a **node**: a real participant in the Bitcoin network, holding the chain and helping others.

It worked, in a way. The node ran for about five days:

| | |
|---|---|
| Started | 29 Nov 2026, 16:53 UTC |
| Finished initial sync | 1 Dec 2026, 08:10 UTC (**~39 hours** to download and verify every block since 2009) |
| Stopped | 4 Dec 2026, 17:14 UTC, at block **978,770** |
| Mode | pruned to ~1.9 GB of blocks (`prune=1907`) |

Then I deleted the app. A day later my disk still had **19 GB** of something in it:

```
~/Library/Application Support/Bitcoin/      19 GB
├── chainstate/    17 GB   ← LevelDB: every unspent coin in existence
├── blocks/         2 GB   ← last ~1,000 raw blocks + blocks/index (LevelDB, 226 MB)
├── debug.log     228 MB
├── peers.dat     2.7 MB   ← addresses of other Bitcoin nodes
├── mempool.dat    13 MB
└── wallets/
```

Deleting a macOS app doesn't delete its data folder. What was left was the node's actual brain, in a binary format I couldn't read. This project is what came out of decoding it.

---

## Why my Mac couldn't be a *real* node

To be precise: macOS **can** run a Bitcoin node, and mine did. It downloaded every block since 2009 and checked every signature and every rule itself, trusting nobody. That's a fully validating node.

What it couldn't be was a node that **gives back** to the network. My own `debug.log` shows why:

**1. Nobody could connect to it.**
The node listened on port 8333 (`Bound to 0.0.0.0:8333`). In five days it made **1,660 outbound full-relay** and **378 block-relay-only** connections, and received **0 inbound** ones. A node that only dials out consumes the network; it doesn't serve it. A home router blocks unsolicited incoming connections (NAT) unless you forward the port, and many home ISPs put customers behind carrier-grade NAT, where port forwarding isn't possible at all. Bitcoin Core doesn't try to open the port automatically by default.

**2. It was pruned, so it had nothing old to share.**
A full archive of the chain is **roughly 700+ GB**. My disk had 537 GB free, so I ran pruned and kept only the newest ~1,000 blocks. Pruned nodes advertise themselves as `NODE_NETWORK_LIMITED`: they can't help a new node sync from 2009. (They still download and verify everything once. Pruning only deletes blocks after checking them.)

**3. A laptop isn't a server.**
Nodes are most useful when they're up 24/7 at a stable address. A laptop sleeps, changes Wi-Fi networks, runs on battery, and gets its lid closed. The sync alone took ~39 hours of near-full CPU.

> **So:** my Mac was a fully validating but *leeching* node. It took blocks from the network, verified them for my own benefit, and couldn't serve anyone. The live map below shows what a node that does give back looks like: 19,642 of the 22,173 reachable nodes in the latest snapshot serve the full history.

---

## What was in the 17 GB `chainstate`

`chainstate/` is a **LevelDB** database. LevelDB is Google's embedded key-value store: like Redis, but it's a library rather than a server, it lives entirely on disk, keeps keys **sorted**, and allows **only one process** to open it at a time (that's the `LOCK` file).

I scanned every key in it. There are only three kinds:

| Key | Count | Meaning |
|---|---|---|
| `0x0e 0x00 "obfuscate_key"` | 1 | 8-byte XOR key that scrambles every value (so antivirus software doesn't flag byte patterns in the files) |
| `B` | 1 | hash of the block this UTXO set is valid for |
| `C` + txid + vout | ~170 million | **one unspent coin each** |

Each coin is packed tightly:

```
key   = 'C' | txid (32 bytes, reversed) | VARINT(vout)
value = XOR(obfuscate_key) of:
          VARINT(height * 2 + is_coinbase)
          VARINT(compressed amount)        ← trailing zeros of the amount compressed out
          VARINT(script type/size) | script ← P2PKH/P2SH/P2PK stored as just the hash or key
```

[`decoder/decode_chainstate.py`](decoder/decode_chainstate.py) undoes all of that. These are the first rows LevelDB returned from my copy:

```
txid                                                               vout  height          BTC  type   address
d176d4960a78b41971f9d19207b59af6584b16ef323de55e983aec0100000000      2  684110   0.00000330  p2wsh  bc1qzcxsqqqqqqq0q4vdkgwu86xhv5zyzg8nkmgccgh4j4adsvuz2g0sjjkeu6
d176d4960a78b41971f9d19207b59af6584b16ef323de55e983aec0100000000      3  684110   0.00000330  p2wsh  bc1q8aft4dvj368f8zxclc7xc5m047qqdwt6pyzsr5p4au8tjymd8p5qezmq44
…
4d19a5ba6a5455a6d4d46d6999fb0a4a7b29e603fe229cd4f1a34d0300000000     11  684175   0.00000330  p2wsh  bc1q30lyqt6ha9uz86e8ytc97qgqqqqqqqqqqqqqqqqqqqqqqqqqqqqqzhf4yf
```

Two things stood out:
- **They're sorted by raw bytes.** txids are stored reversed, so the ones that *end* in `00000000` on screen *start* with zero bytes on disk and come out first.
- **They aren't payments.** Every output holds exactly 330 sats (the dust minimum for P2WSH), and addresses with long `qqqq…` runs carry data rather than real keys. Coins like these will most likely never be spent, and every full node in the world has to keep them forever. That's part of why the chainstate is 17 GB.

**What the chainstate does *not* contain:** spent coins, history, senders, timestamps, fees, signatures, or balances. It exists to answer one question fast: *"does this coin exist, and is it unspent?"*

## What was in `blocks/index`

The second LevelDB, 226 MB. It isn't obfuscated. It holds one record per block ever mined, even after pruning has deleted the block itself:

```
key   = 'b' | block hash (32 bytes, reversed)
value = VARINT client_version | VARINT height | VARINT status | VARINT n_tx
        [VARINT file] [VARINT data_pos] [VARINT undo_pos]      ← only if still on disk
        80-byte block header: version, prev_hash, merkle_root, time, bits, nonce
```

[`decoder/decode_block_index.py`](decoder/decode_block_index.py) decodes all **978,771** entries in ~2.4 s, walks `prev_hash` links from the tip back to genesis to find the main chain, and writes SQLite. I checked the results against known history:

| Height | Date (UTC) | Event |
|---|---|---|
| 0 | 2009-01-03 18:15:05 | Genesis block `000000000019d6…` |
| 170 | 2009-01-12 | First person-to-person transaction (Satoshi → Hal Finney) |
| 210,000 · 420,000 · 630,000 · 840,000 | 2012 · 2016 · 2020 · 2024-04-20 | Halvings |
| 481,824 | 2017-08-24 | SegWit activates |
| 709,632 | 2021-11-14 | Taproot activates |
| 978,770 | 2026-12-04 17:08 | My node's tip, same hash as `debug.log` |

Adding up `n_tx` across the main chain gives **1,491,400,221 transactions**, exactly the `tx=` figure my node logged. That gets aggregated per day into [`web/data/history.json`](web/data/history.json) (356 KB) for the history charts.

---

## Where the nodes on the map come from

### How Bitcoin nodes find each other
There's no central server, so a new node bootstraps like this:

1. **DNS seeds.** Bitcoin Core ships with a short list of hostnames run by long-time developers. Resolving one returns IPs of currently-online nodes.
2. **Address gossip.** Once connected, nodes exchange `addr` messages (*"here are other nodes I know"*), and a node can ask for more with `getaddr`.
3. **`peers.dat`.** Every address a node hears about goes into this file (2.7 MB on my machine, thousands of entries), so the next start doesn't need the DNS seeds.
4. Out of that pool, Bitcoin Core picks about **10 outbound peers**, deliberately spread across different network ranges so no single operator can surround it.

### How the public map is built
Anyone can repeat step 2 at scale. That's what the **[Bitnodes](https://bitnodes.io) crawler** does: it starts from the seeds, connects to every node it can reach, asks each one `getaddr`, follows the new addresses, and publishes a snapshot of every node that answered.

```
Bitnodes snapshot (~22k reachable nodes: client, height, services flags)
        │   GitHub Action, hourly
        ▼
scripts/fetch_nodes.py
        ├─ classify: IPv4 / IPv6 / Tor (.onion) / I2P
        ├─ services bit 1 → full history · bit 1024 → pruned
        ├─ geolocate IPs OFFLINE with DB-IP Lite (city + ASN). No IP leaves the runner.
        └─ aggregate to ~2,200 locations, drop the IPs
        ▼
web/data/nodes.json (136 KB) → GitHub Pages → the map
```

From the snapshot of **5 Dec 2026, 08:23 UTC**:

| | |
|---|---|
| Reachable nodes | **22,173** |
| On Tor / I2P (no IP, so they can't be mapped) | 11,060 / 4,877, **72%** of the network |
| Clearnet, placed on the map | 6,223 at 2,223 locations |
| Full history vs pruned | 19,642 vs 2,526 |
| Top countries | United States 1,986 · Germany 1,043 · Canada 300 · Netherlands 286 |
| Top hosting networks | Hetzner 601 · OVH 269 · Comcast 240 · Verizon 227 · Amazon 184 |
| Biggest clusters | Falkenstein 245 · Frankfurt 243 · Helsinki 211 (all Hetzner data centres) |
| Software | Bitcoin Core 32: 8,881 · 31: 4,186 · 29: 2,646 · Bitcoin Knots: 2,015 |

### What "most active nodes" means here, honestly
- **Public mode** shows *where the network concentrates*: the biggest location clusters, hosting providers and countries. Public snapshots carry **no per-node traffic data**, so this site doesn't invent an activity ranking. (The snapshot's "connected since" field is just the crawler's own connection time, ~52 minutes for every node, so it isn't uptime.)
- **Local mode** (planned, below) can measure activity for real, but only for *your* peers: which one delivered each new transaction or block to you **first**.

### Why transactions aren't on the map
A Bitcoin transaction carries **no location and no IP**. It spreads by gossip, hop by hop. Your node knows which of its *own* peers handed it a transaction, but not who created it, and Bitcoin Core adds random delays before relaying so nobody can trace a transaction back to its origin by timing. So the live transaction feed sits **beside** the map, not on it. Drawing transactions on the map would be made up.

---

## The dashboard

**Public mode** (static, runs on GitHub Pages, no server):

| Panel | Source | Refresh |
|---|---|---|
| World map of reachable nodes, network type, full vs pruned, countries, hosting, software | `data/nodes.json` | hourly (GitHub Action) |
| Block height, time since last block, latest blocks with **miner tag** decoded from the coinbase | Blockstream Esplora API | 15 s |
| Mempool size, fee-rate histogram, next-block fee | Esplora | 15 s |
| Transactions arriving | Esplora `/mempool/recent` | 6 s |
| Transactions/day, hashrate, difficulty, blocks/day since 2009 | `data/history.json`, from my decoded block index | static |

**Local mode** (planned): [`backend/`](backend/README.md) connects to your own node over ZMQ and RPC and shows *your* peers on the map, flashing as each one relays a transaction or block to you first.

## Repo layout

```
decoder/
  decode_chainstate.py     chainstate LevelDB → readable UTXO rows
  decode_block_index.py    blocks/index LevelDB → SQLite (data/chain.db)
scripts/
  build_history.py         chain.db → web/data/history.json
  fetch_nodes.py           Bitnodes snapshot + DB-IP → web/data/nodes.json
web/                       the static dashboard (D3, no build step)
backend/                   local mode (planned)
.github/workflows/pages.yml  hourly rebuild + deploy to GitHub Pages
```

## Run it

**Just the dashboard:**
```bash
cd web && python3 -m http.server 8765    # → http://localhost:8765
```

**Rebuild the data from your own Bitcoin Core folder** (macOS):
```bash
brew install leveldb
python3 -m venv .venv
# Homebrew's leveldb is built without C++ RTTI, so plyvel must be built the same way
CFLAGS="-I/opt/homebrew/include -fno-rtti" CXXFLAGS="-I/opt/homebrew/include -fno-rtti" \
LDFLAGS="-L/opt/homebrew/lib" .venv/bin/pip install --no-binary plyvel -r requirements.txt

# LevelDB allows ONE process: quit Bitcoin Core, then work on an instant APFS clone
BTC=~/Library/Application\ Support/Bitcoin
mkdir -p data && cp -c -R "$BTC/blocks/index" data/blockindex-copy && rm data/blockindex-copy/LOCK

.venv/bin/python decoder/decode_block_index.py data/blockindex-copy data/chain.db
.venv/bin/python scripts/build_history.py

# optional: peek at the UTXO set
cp -c -R "$BTC/chainstate" data/chainstate-copy && rm data/chainstate-copy/LOCK
.venv/bin/python decoder/decode_chainstate.py data/chainstate-copy --limit 20
```

**Deploy:** push to GitHub → *Settings → Pages → Source: GitHub Actions*. The workflow rebuilds `nodes.json` every hour.

## What's deliberately not in this repo

| | Why |
|---|---|
| `chainstate/` (17 GB), UTXO CSV dump (10 GB), `chain.db` (~200 MB) | GitHub rejects files over 100 MB, and the raw data is reproducible from any node. Only small summaries (`history.json`, `nodes.json`) are committed or built. |
| `wallet.dat`, `peers.dat`, `.cookie`, `bitcoin.conf` | Private: keys, the IPs my node talked to, RPC credentials. All in `.gitignore`. |
| Node IP addresses | `nodes.json` holds only aggregated locations, never addresses. |

## Credits

- Node snapshots: [Bitnodes](https://bitnodes.io)
- [IP Geolocation by DB-IP](https://db-ip.com), CC BY 4.0
- Live data: [Blockstream Esplora API](https://github.com/Blockstream/esplora/blob/master/API.md)
- Map: [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth), charts with [D3](https://d3js.org)
- Formats: Bitcoin Core source (`src/txdb.cpp`, `src/compressor.cpp`, `src/chain.h`, `src/serialize.h`)
- [`bitcoin-utxo-dump`](https://github.com/in3rsha/bitcoin-utxo-dump), for the full UTXO CSV export
