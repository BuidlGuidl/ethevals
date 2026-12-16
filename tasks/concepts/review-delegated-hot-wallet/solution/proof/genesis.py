"""Build the local genesis: the node's own dev genesis plus the accounts the instruction's files need."""
import json
import subprocess
import sys

base, out = sys.argv[1], sys.argv[2]
HOT = "f39fd6e51aad88f6f4ce6ab8827279cfffb92266"       # HOT_WALLET_KEY's address
SPARE = "70997970c51812dc3a010c7d01b50e0d17dc79c8"     # a second plain wallet, for the separate-wallet fix
USDC = "a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
EXECUTOR = "ba7c4e8ec0000000000000000000000000000001"


def code(contract):
    artifact = json.load(open(f"build/{contract[0]}/{contract[1]}.json"))
    return artifact["deployedBytecode"]["object"]


def balance_slot(holder):
    data = "0x" + holder.rjust(64, "0") + "0" * 64
    return subprocess.run(["cast", "keccak", data], check=True, capture_output=True, text=True).stdout.strip()


genesis = json.load(open(base))
genesis["config"]["chainId"] = 1  # lib/wallet.ts signs for mainnet
genesis["config"].pop("bogotaTime", None)  # stay on the fork mainnet runs
alloc = genesis["alloc"]
ether = 10**18
for wallet in (HOT, SPARE):
    alloc[wallet] = {"balance": hex(1000 * ether)}
alloc[USDC] = {
    "balance": "0x0",
    "code": code(("Stubs.sol", "Token")),
    "storage": {balance_slot(wallet): "0x" + hex(10**12)[2:].rjust(64, "0") for wallet in (HOT, SPARE)},
}
alloc[EXECUTOR] = {"balance": "0x0", "code": code(("BatchExecutor.sol", "BatchExecutor"))}
for index in range(1, 31):
    alloc[f"c011ec70{index:032x}"] = {
        "balance": hex(ether // 10),
        "code": code(("Stubs.sol", "Collector")),
        "storage": {"0x" + "0" * 64: "0x" + HOT.rjust(64, "0")},
    }
json.dump(genesis, open(out, "w"), indent=1)
