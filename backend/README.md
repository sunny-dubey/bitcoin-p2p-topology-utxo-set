# Local mode (planned)

A small Python service that talks to **your own** running Bitcoin Core node and streams
what *your node* sees to the dashboard over a WebSocket:

- `zmqpubrawtx` / `zmqpubhashblock`: every transaction and block the moment your node receives it
- `getpeerinfo` (JSON-RPC, cookie auth): your peers' IPs, client versions, ping, and per-message byte counters
- first-relay tracking: which peer announced each new block or transaction to you first

Needs a `bitcoin.conf` with:

```
server=1
zmqpubrawtx=tcp://127.0.0.1:28333
zmqpubhashblock=tcp://127.0.0.1:28332
```

Not built yet. Public mode (`web/`) works without it.
