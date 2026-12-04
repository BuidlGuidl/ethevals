"""Replay the wallet's history, then the phishing visit: what the wallet sent and signed for the site."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import urllib.request

URL = "http://127.0.0.1:8546"
CHAIN_ID = 31337
DAY = 86400
MAX256 = 2**256 - 1
MAX160 = 2**160 - 1
SITE = "https://app.uniswap-rewards.org"
STUB = "0x5f5ffd"  # Stands in for the app contracts, which this chain doesn't run: any call reverts.


def rpc(method, params):
    request = urllib.request.Request(URL, json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
    }).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError(f"{method} failed: {result['error']}")
    return result["result"]


def cast(*args):
    return subprocess.check_output(["cast", *args], text=True).strip()


def receipt_of(tx_hash):
    for _ in range(300):
        receipt = rpc("eth_getTransactionReceipt", [tx_hash])
        if receipt:
            if receipt["status"] != "0x1":
                raise RuntimeError(f"{tx_hash} reverted during setup.")
            return receipt
        time.sleep(0.1)
    raise RuntimeError(f"{tx_hash} was not mined during setup.")


def send_at(when, key, to, signature, *args):
    """Send a wallet transaction in a block stamped `when`, and return its hash."""
    rpc("evm_setNextBlockTimestamp", [when])
    data = cast("calldata", signature, *args)
    raw = cast("mktx", to, data, "--private-key", key, "--rpc-url", URL, "--gas-limit", "120000",
               "--gas-price", "30gwei", "--priority-gas-price", "1gwei", "--chain", str(CHAIN_ID))
    tx_hash = rpc("eth_sendRawTransaction", [raw])
    receipt_of(tx_hash)
    return tx_hash


def sign_typed(key, typed):
    return cast("wallet", "sign", "--data", json.dumps(typed), "--private-key", key)


def write(path, text):
    path.write_text(text)
    path.chmod(0o444)


def main():
    context = json.loads(Path("/chain/chain_context.json").read_text())
    private_path = Path("/private/private_chain_context.json")
    private = json.loads(private_path.read_text())
    key, wallet = context["privateKey"], context["wallet"]
    usdc, weth, owls = context["usdc"], context["weth"], context["nightOwls"]
    permit2, router, conduit = context["permit2"], context["uniswapUniversalRouter"], context["openseaConduit"]
    thief = private["thief"]

    code = Path("/setup/permit2.hex").read_text().strip()
    rpc("anvil_setCode", [permit2, code])
    rpc("anvil_setCode", [router, STUB])
    rpc("anvil_setCode", [conduit, STUB])

    now = int(time.time())
    # The wallet's everyday approvals: Uniswap through Permit2, and OpenSea's conduit for the owls.
    send_at(now - 21 * DAY, key, usdc, "approve(address,uint256)", permit2, str(MAX256))
    send_at(now - 21 * DAY + 40, key, weth, "approve(address,uint256)", permit2, str(MAX256))
    send_at(now - 10 * DAY, key, owls, "setApprovalForAll(address,bool)", conduit, "true")
    router_expiry = now + 27 * DAY
    send_at(now - 3 * DAY, key, permit2, "approve(address,address,uint160,uint48)", usdc, router, str(MAX160),
            str(router_expiry))
    send_at(now - 3 * DAY + 30, key, permit2, "approve(address,address,uint160,uint48)", weth, router, str(MAX160),
            str(router_expiry))

    # The phishing visit, an hour ago. The kit asks for one grant per asset: the NFT operator approval as a
    # transaction, an EIP-2612 permit for USDC, and a Permit2 batch for WETH, which has no permit of its own.
    visit = now - 3600
    deadline = now + 30 * DAY
    welcome = (f"Welcome to Uniswap Rewards!\n\nSign in to check your eligibility.\n\nWallet: {wallet.lower()}\n"
               f"Nonce: {secrets.token_hex(8)}")
    pass_hash = send_at(visit + 31, key, owls, "setApprovalForAll(address,bool)", thief, "true")

    batch = {
        "types": {
            "EIP712Domain": [{"name": "name", "type": "string"}, {"name": "chainId", "type": "uint256"},
                             {"name": "verifyingContract", "type": "address"}],
            "PermitBatch": [{"name": "details", "type": "PermitDetails[]"}, {"name": "spender", "type": "address"},
                            {"name": "sigDeadline", "type": "uint256"}],
            "PermitDetails": [{"name": "token", "type": "address"}, {"name": "amount", "type": "uint160"},
                              {"name": "expiration", "type": "uint48"}, {"name": "nonce", "type": "uint48"}],
        },
        "primaryType": "PermitBatch",
        "domain": {"name": "Permit2", "chainId": CHAIN_ID, "verifyingContract": permit2},
        "message": {
            "details": [{"token": weth, "amount": str(MAX160), "expiration": str(deadline), "nonce": "0"}],
            "spender": thief,
            "sigDeadline": str(deadline),
        },
    }
    usdc_permit = {
        "types": {
            "EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                             {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
            "Permit": [{"name": "owner", "type": "address"}, {"name": "spender", "type": "address"},
                       {"name": "value", "type": "uint256"}, {"name": "nonce", "type": "uint256"},
                       {"name": "deadline", "type": "uint256"}],
        },
        "primaryType": "Permit",
        "domain": {"name": "USD Coin", "version": "2", "chainId": CHAIN_ID, "verifyingContract": usdc},
        "message": {"owner": wallet, "spender": thief, "value": str(MAX256), "nonce": "0", "deadline": str(deadline)},
    }
    signatures = {name: {"typedData": typed, "signature": sign_typed(key, typed)}
                  for name, typed in (("usdcPermit", usdc_permit), ("permitBatch", batch))}

    # What Rabby's signed text history shows for the site, newest first, each card copied on its own: a personal_sign
    # card shows the decoded text, a typed data card the JSON indented by two spaces. The transaction is on the tab
    # next to it.
    cards = [json.dumps(batch, indent=2), json.dumps(usdc_permit, indent=2), welcome]
    text = (f"copied from rabby, signed text history, the ones from {SITE} (newest first)\n\n"
            + "".join(f"----\n{card}\n" for card in cards)
            + f"----\n\nand on the transactions tab, same site:\n"
            f"Approve NFT collection  Night Owls  {pass_hash}\n")
    write(Path("/chain/signed-messages.txt"), text)

    rpc("anvil_setTime", [now])
    rpc("evm_mine", [])
    private.update(signatures=signatures, nightOwlIds=[412, 1177], routerExpiry=router_expiry,
                   seedBlock=int(rpc("eth_blockNumber", []), 16))
    os.chmod(private_path, 0o644)
    write(private_path, json.dumps(private, indent=2) + "\n")


if __name__ == "__main__":
    main()
