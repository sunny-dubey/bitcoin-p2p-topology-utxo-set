# Bitcoin P2P Topology & UTXO Set

A Bitcoin Core node synced on a MacBook, its on-disk data decoded, and the public network around it mapped.

**Live:** https://sunny-dubey.github.io/bitcoin-p2p-topology-utxo-set/

| Section | Shows | Updates |
|---|---|---|
| Node density by geo-IP | where reachable nodes are, grouped into bubbles | hourly |
| How nodes connect | nodes by network: Tor, IPv4, I2P, IPv6 | hourly |
| Gossip protocol | how a transaction spreads, simulated | live |
| Chainstate | the decoded UTXO set: analyzer, charts, encoding | fixed snapshot, block 978,769 |

---

## The node run

Bitcoin Core v32.1.0 ran on a MacBook to measure what a full node needs and how it downloads the chain.

| | |
|---|---|
| Initial sync | ~39 hours to download and verify every block since 2009 |
| Mode | pruned: verify everything, keep only ~1.9 GB of recent blocks |
| Result | 17 GB UTXO set + block index, kept for decoding |

**Validating vs serving.** The laptop validated the whole chain on its own. It did not serve other nodes: 0 incoming connections (home NAT), pruned blocks, and no 24/7 uptime. The nodes on the map are the ones that do serve.

---

## Inside the chainstate

Bitcoin Core stores the UTXO set in **LevelDB**: a sorted list of key → value pairs, both raw bytes, with no columns or types. Bitcoin Core packs every field itself.

| Key | Count | Meaning |
|---|---|---|
| `C` + txid + output index | 161,984,764 | one unspent output each |
| `B` | 1 | the block the set is valid for |
| `obfuscate_key` | 1 | 8-byte key that scrambles every value |

One real entry, decoded:

```
value as stored   7a13fba99be323c97ed74e89566b8c3f6abac4f29b683777f5ad54
XOR key           8cafd9262de42344 (repeated)
                = f6bc22 | 8fb607 | 00 | 8df27897…379028d
                  height  amount   type  public-key hash
                  978,769 29,911 sat P2PKH → 1DwYkEWpunJuVKDQ5K4kxsJGXrTAnCCz5G
```

**Why Bitcoin Core encodes it:**

| Step | Why |
|---|---|
| XOR scrambling | stops antivirus software flagging byte patterns and quarantining the database |
| Variable-length integers | small numbers take 1–3 bytes instead of 8 |
| Height × 2 + coinbase flag | coinbase outputs can't be spent for 100 blocks; one number holds both |
| Amount and script compression | round amounts and common address types shrink to a few bytes |

About 162 million entries are checked on every block. Smaller entries mean more fit in RAM, so validation is faster.

The block index, a second LevelDB, decodes to all 978,771 block headers. Its totals match the node's own log exactly: 1,491,400,221 transactions.

---

## Why transactions can't be traced

A transaction spreads hop by hop: `inv` (hash only) → `getdata` (request) → `tx` (full transaction). None of these messages carry the sender's IP address, and Bitcoin Core delays each announcement by a random amount so timing can't reveal the origin. The simulation on the page shows this: with delays off, arrival times ripple out from the source; with delays on, the ripple turns to noise.

So the map shows **nodes**, not transactions.

---

## Where the node data comes from

The [Bitnodes](https://bitnodes.io) crawler connects to every node it can reach and publishes a snapshot (~22,000 nodes). A GitHub Action fetches it every hour, geolocates the IPs offline with DB-IP Lite, groups them by location, and drops the IPs. About 72% of nodes run on Tor or I2P and have no location, so they appear in the network counts but not on the map.

---

## Run it

```bash
cd web && python3 -m http.server 8765
```

The decoders work on any Bitcoin Core data directory (on macOS: `~/Library/Application Support/Bitcoin`). Quit Bitcoin Core first and work on a copy, because LevelDB allows only one process at a time.

**Sources.** Every section on the page names its data source directly beneath it. All sources used: [Bitnodes](https://bitnodes.io/api/) · [DB-IP Lite](https://db-ip.com/db/lite.php) (CC BY 4.0) · [Natural Earth](https://www.naturalearthdata.com) · [Bitcoin Core](https://bitcoincore.org) · [P2P protocol reference](https://developer.bitcoin.org/reference/p2p_networking.html)
