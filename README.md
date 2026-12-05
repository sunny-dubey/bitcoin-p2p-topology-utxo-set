# Bitcoin P2P Topology & UTXO Set

Where Bitcoin nodes that accept incoming connections are, how they connect, how transactions propagate, and what the UTXO set (Bitcoin Core chainstate) contains.

**Live:** https://sunny-dubey.github.io/bitcoin-p2p-topology-utxo-set/

## What it shows

1. **Node density by geo-IP:** reachable nodes, geolocated, combined into bubbles that split as you zoom.
2. **How nodes connect:** reachable nodes by network: Tor, I2P, IPv4, IPv6.
3. **Gossip protocol:** a simulation of `inv` / `getdata` propagation.
4. **Chainstate visualizer:** the UTXO set through block 978,769, decoded from a Bitcoin Core chainstate.

Node data refreshes hourly via GitHub Actions; the chainstate is a fixed snapshot.

## How the data is made

| Data | Source | Code |
|---|---|---|
| Reachable nodes | [Bitnodes snapshot API](https://bitnodes.io/api/), geolocated offline with [DB-IP Lite](https://db-ip.com/db/lite.php) | `scripts/fetch_nodes.py` → `web/data/nodes.json` |
| Connection limits | [Bitcoin Core `net.h`](https://github.com/bitcoin/bitcoin/blob/master/src/net.h) | — |
| Gossip messages | [P2P protocol reference](https://developer.bitcoin.org/reference/p2p_networking.html) | `web/app.js` (simulation) |
| UTXO set | `chainstate` folder in [Bitcoin Core](https://bitcoincore.org/en/download/)'s data directory | `decoder/decode_chainstate.py` + `scripts/build_chainstate.py` → `web/data/chainstate.json` |
| Block dates | `blocks/index` folder in the same data directory | `decoder/decode_block_index.py` → `data/chain.db` |
| Basemap | [Natural Earth](https://www.naturalearthdata.com) via [world-atlas](https://github.com/topojson/world-atlas) | — |

Bitcoin Core data directory: macOS `~/Library/Application Support/Bitcoin` · Linux `~/.bitcoin` · Windows `%LOCALAPPDATA%\Bitcoin`

## Run locally

```bash
cd web && python3 -m http.server 8765
```

Rebuild the chainstate summary (quit Bitcoin Core first; on macOS `plyvel` needs `brew install leveldb` and `CFLAGS/CXXFLAGS=-fno-rtti`):

```bash
python3 -m venv .venv && .venv/bin/pip install --no-binary plyvel -r requirements.txt
.venv/bin/python decoder/decode_block_index.py <copy of blocks/index> data/chain.db
.venv/bin/python scripts/build_chainstate.py ~/Library/Application\ Support/Bitcoin/chainstate
```

## Not in the repo

Raw node data (17 GB chainstate) and `wallet.dat`. Only small summaries are committed.

IP geolocation by [DB-IP](https://db-ip.com) (CC BY 4.0).
