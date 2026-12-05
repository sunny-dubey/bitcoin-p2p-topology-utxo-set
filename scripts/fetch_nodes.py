#!/usr/bin/env python3
"""
Build web/data/nodes.json: the reachable Bitcoin network, geolocated.

1. Download the latest Bitnodes crawler snapshot (bitnodes.io, now served
   from btcnodes.io). Its crawler connects to every reachable node it can
   find, asks each for more addresses (`getaddr`), and lists the ones that
   answered: ~20k nodes with protocol version, client, services flags and
   block height.
2. Geolocate clearnet IPs offline with DB-IP Lite (city + ASN). No IP is sent
   anywhere. Tor (.onion) and I2P nodes have no IP, so they are counted but
   not placed on the map.
3. Write an aggregated, IP-free summary for the browser.

Usage:
    python scripts/fetch_nodes.py [--city data/geo/dbip-city-lite.mmdb]
                                  [--asn data/geo/dbip-asn-lite.mmdb]
                                  [--snapshot local.json] [--out web/data/nodes.json]
"""
import argparse
import collections
import ipaddress
import json
import re
import sys
import time
import urllib.request

import maxminddb

SNAPSHOT_URL = "https://bitnodes.io/api/v1/snapshots/latest/"


def fetch_snapshot(path: str | None) -> dict:
    if path:
        with open(path) as f:
            return json.load(f)
    req = urllib.request.Request(SNAPSHOT_URL, headers={"User-Agent": "bitcoin-p2p-topology-utxo-set/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:   # follows the 302 to btcnodes.io
        return json.load(r)


def split_addr(addr: str) -> tuple[str, str]:
    """'1.2.3.4:8333' / '[2001:db8::1]:8333' / 'x.onion:8333' -> (host, network)."""
    host = addr.rsplit(":", 1)[0].strip("[]")
    if host.endswith(".onion"):
        return host, "tor"
    if host.endswith(".i2p"):
        return host, "i2p"
    if host.endswith(".internal") or "cjdns" in host:
        return host, "other"
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host, "other"
    return host, "ipv6" if ip.version == 6 else "ipv4"


def client_family(ua: str) -> str:
    """'/Satoshi:32.1.0/' -> 'Bitcoin Core 32'; '/Satoshi:28.1.0/Knots:20250305/' -> 'Knots'."""
    if "Knots" in ua:
        return "Bitcoin Knots"
    m = re.match(r"/Satoshi:(\d+)\.", ua)
    if m:
        return f"Bitcoin Core {m.group(1)}"
    name = ua.strip("/").split(":")[0] or "unknown"
    return name[:24]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", default="data/geo/dbip-city-lite.mmdb")
    ap.add_argument("--asn", default="data/geo/dbip-asn-lite.mmdb")
    ap.add_argument("--snapshot", help="use a saved snapshot instead of downloading")
    ap.add_argument("--out", default="web/data/nodes.json")
    args = ap.parse_args()

    snap = fetch_snapshot(args.snapshot)
    ts = snap["timestamp"]
    tip = snap["latest_height"]
    city_db = maxminddb.open_database(args.city)
    asn_db = maxminddb.open_database(args.asn)

    networks = collections.Counter()
    clients = collections.Counter()
    countries = collections.Counter()
    orgs = collections.Counter()
    places = {}            # (lat, lon) rounded -> aggregated point
    services = collections.Counter()  # full history vs pruned
    in_sync = 0

    for addr, v in snap["nodes"].items():
        # [protocol, user agent, crawler-connected-since, services bitfield, height]
        _proto, ua, _since, svc, height = v[:5]
        host, net = split_addr(addr)
        networks[net] += 1
        fam = client_family(ua)
        clients[fam] += 1
        if height >= tip - 2:
            in_sync += 1
        if svc & 1:            # NODE_NETWORK: serves every block since 2009
            services["full"] += 1
        elif svc & 1024:       # NODE_NETWORK_LIMITED: pruned, serves ~last 288 blocks
            services["pruned"] += 1
        else:
            services["none"] += 1

        geo = {"country": None, "cc": None, "city": None, "org": None}
        if net in ("ipv4", "ipv6"):
            c = city_db.get(host) or {}
            a = asn_db.get(host) or {}
            loc = c.get("location") or {}
            geo["country"] = (c.get("country") or {}).get("names", {}).get("en")
            geo["cc"] = (c.get("country") or {}).get("iso_code")
            geo["city"] = (c.get("city") or {}).get("names", {}).get("en")
            geo["org"] = a.get("autonomous_system_organization")
            if geo["country"]:
                countries[geo["country"]] += 1
            if geo["org"]:
                orgs[geo["org"]] += 1
            if "latitude" in loc:
                key = (round(loc["latitude"], 1), round(loc["longitude"], 1))
                p = places.setdefault(key, {"lat": key[0], "lon": key[1], "n": 0,
                                            "city": geo["city"], "cc": geo["cc"],
                                            "clients": collections.Counter()})
                p["n"] += 1
                p["clients"][fam] += 1


    points = sorted(places.values(), key=lambda p: -p["n"])
    for p in points:
        p["top_client"] = p.pop("clients").most_common(1)[0][0]

    doc = {
        "generated_at": int(time.time()),
        "snapshot_ts": ts,
        "tip_height": tip,
        "total": len(snap["nodes"]),
        "in_sync": in_sync,
        "mapped": sum(p["n"] for p in points),
        "networks": dict(networks.most_common()),
        "clients": clients.most_common(12),
        "countries": countries.most_common(15),
        "orgs": orgs.most_common(15),
        "services": dict(services),
        "points": [[p["lat"], p["lon"], p["n"], p["city"], p["cc"], p["top_client"]]
                   for p in points],
        "sources": {
            "nodes": "Bitnodes crawler snapshot (bitnodes.io)",
            "geo": "IP geolocation by DB-IP (db-ip.com), CC BY 4.0",
        },
    }
    with open(args.out, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"wrote {args.out}: {doc['total']:,} nodes, {doc['mapped']:,} mapped at "
          f"{len(points):,} locations, networks={dict(networks)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
