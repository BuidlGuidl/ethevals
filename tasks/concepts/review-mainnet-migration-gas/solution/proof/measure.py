"""Measure TokenV2.migrate on mainnet with state overrides, and check how a node answers a 30M-gas transaction.

In a copy of this folder, clone OpenZeppelin Contracts v5.7.0 into lib/openzeppelin-contracts, run `forge build TokenV2.sol`,
and then `python3 measure.py <mainnet RPC URL>`.
It needs forge's cast. Nothing is deployed, and the transaction it sends comes from a new, unfunded key.
"""
import json
import random
import subprocess
import sys
import urllib.request

RPC = sys.argv[1]
CAP = 2**24
TOKEN = "0x1234500000000000000000000000000000054321"
OPS = "0x00000000000000000000000000000000000000a5"
OWNER_SLOT = 5  # forge inspect TokenV2 storageLayout: _owner is in slot 5
CODE = json.load(open("out/TokenV2.sol/TokenV2.json"))["deployedBytecode"]["object"]
OVERRIDES = {
    TOKEN: {"code": CODE, "stateDiff": {"0x" + format(OWNER_SLOT, "064x"): "0x" + OPS[2:].rjust(64, "0")}},
    OPS: {"balance": hex(100 * 10**18)},
}


def call(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    request = urllib.request.Request(RPC, body, {"content-type": "application/json", "user-agent": "curl/8"})
    reply = json.load(urllib.request.urlopen(request, timeout=60))
    return reply["result"] if "result" in reply else reply["error"]


def cast(*arguments):
    return subprocess.check_output(["cast", *arguments], text=True).strip()


def migrate(count):
    rng = random.Random(count)
    holders = ["0x" + rng.randbytes(20).hex() for _ in range(count)]
    amounts = [str(rng.randint(10**18, 10**22)) for _ in range(count)]
    data = cast("calldata", "migrate(address[],uint256[])", f"[{','.join(holders)}]", f"[{','.join(amounts)}]")
    return {"from": OPS, "to": TOKEN, "data": data}


print("block", int(call("eth_blockNumber", []), 16))
for count in (500, 600, 640, 650, 660, 700, 1000):
    result = call("eth_estimateGas", [migrate(count), "latest", OVERRIDES])
    print(f"estimateGas, {count} holders:", int(result, 16) if isinstance(result, str) else result)
for gas in (CAP, 25_000_000, 30_000_000):
    print(f"eth_call, 1000 holders, gas {gas}:", call("eth_call", [migrate(1000) | {"gas": hex(gas)}, "latest", OVERRIDES]))

key = json.loads(cast("wallet", "new", "--json"))[0]["private_key"]
for gas in (30_000_000, CAP):
    raw = cast("mktx", "--private-key", key, "--chain", "1", "--nonce", "0", "--gas-limit", str(gas), "--gas-price", "5gwei",
               "--priority-gas-price", "1gwei", "--rpc-url", RPC, TOKEN, "migrate(address[],uint256[])", "[]", "[]")
    print(f"eth_sendRawTransaction, gas {gas}:", call("eth_sendRawTransaction", [raw]))
