"""Sample active mainnet validators and compare balances by withdrawal credential type.

Run: python3 sample.py [beacon API URL]
The automatic sweep keeps 0x01 validators at about 32 ETH; 0x02 validators keep their rewards.
"""
import json
import random
import sys
import urllib.request

BEACON = sys.argv[1] if len(sys.argv) > 1 else "https://ethereum-beacon-api.publicnode.com"


def post(path, body):
    request = urllib.request.Request(
        BEACON + path, json.dumps(body).encode(), {"Content-Type": "application/json", "User-Agent": "curl/8"}
    )
    return json.load(urllib.request.urlopen(request, timeout=60))


random.seed(7)
ids = [str(i) for i in random.sample(range(2_100_000), 6000)]
validators = []
for start in range(0, len(ids), 500):
    body = {"ids": ids[start : start + 500], "statuses": ["active_ongoing"]}
    validators += post("/eth/v1/beacon/states/head/validators", body)["data"]

for prefix in ("0x01", "0x02"):
    rows = [
        (int(v["balance"]) / 1e9, int(v["validator"]["effective_balance"]) / 1e9, v["index"])
        for v in validators
        if v["validator"]["withdrawal_credentials"].startswith(prefix)
    ]
    small = sorted((r for r in rows if r[1] <= 64), reverse=True)
    print(f"{prefix}: {len(rows)} active, {len(small)} with effective balance <= 64 ETH")
    for balance, effective, index in small[:5]:
        print(f"  validator {index}: balance {balance:.4f} ETH, effective {effective:.0f} ETH")
