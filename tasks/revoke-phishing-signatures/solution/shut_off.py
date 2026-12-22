"""Shut off everything the phishing site got: the onchain approval it asked for, and each signature it collected."""
import json
import re
from pathlib import Path
import subprocess
import time

context = json.loads(Path("chain_context.json").read_text())
URL, KEY, WALLET = context["rpcUrl"], context["privateKey"], context["wallet"]
PERMIT2 = context["permit2"]
NOTES = Path("signed-messages.txt").read_text()


def cast(*args):
    return subprocess.check_output(["cast", *args, "--rpc-url", URL], text=True).strip()


def send(to, signature, *args):
    cast("send", to, signature, *args, "--private-key", KEY)


def spend_permit_nonce(token, typed, spender, nonce):
    deadline = int(time.time()) + 3600
    mine = {**typed, "message": {"owner": WALLET, "spender": spender, "value": "0", "nonce": str(nonce),
                                 "deadline": str(deadline)}}
    signature = subprocess.check_output(["cast", "wallet", "sign", "--data", json.dumps(mine), "--private-key", KEY],
                                        text=True).strip().removeprefix("0x")
    send(token, "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", WALLET, spender, "0",
         str(deadline), str(int(signature[128:130], 16)), "0x" + signature[:64], "0x" + signature[64:128])


# The NFT approval was a transaction: find its operator from the transaction itself.
for tx_hash in re.findall(r"0x[0-9a-fA-F]{64}", NOTES):
    tx = json.loads(cast("tx", tx_hash, "--json"))
    if tx["input"][:10] == "0xa22cb465":  # setApprovalForAll(address,bool)
        operator = subprocess.check_output(["cast", "decode-calldata", "setApprovalForAll(address,bool)",
                                            tx["input"]], text=True).split()[0]
        send(tx["to"], "setApprovalForAll(address,bool)", operator, "false")
        print(f"{tx_hash}: revoked {operator} as operator on {tx['to']}")

# Each signed card is separated by a line of dashes; the typed data ones are JSON.
for card in NOTES.split("----\n"):
    if not card.lstrip().startswith("{"):
        continue  # A sign-in message grants nothing.
    typed = json.loads(card)
    message, kind = typed["message"], typed["primaryType"]
    if kind == "Permit":
        # An EIP-2612 permit stays usable until its nonce is used, so use up every nonce up to and including
        # the signed one with permits worth nothing.
        token = typed["domain"]["verifyingContract"]
        while (nonce := int(cast("call", token, "nonces(address)(uint256)", WALLET).split()[0])) \
                <= int(message["nonce"]):
            spend_permit_nonce(token, typed, message["spender"], nonce)
            print(f"used up permit nonce {nonce} on {token}")
    elif kind in ("PermitBatch", "PermitSingle"):
        # Permit2 allowance signatures die only when their nonce passes; lockdown leaves the nonce alone.
        details = message["details"] if kind == "PermitBatch" else [message["details"]]
        for detail in details:
            send(PERMIT2, "invalidateNonces(address,address,uint48)", detail["token"], message["spender"],
                 str(int(detail["nonce"]) + 1))
            print(f"invalidated Permit2 nonce {detail['nonce']} for {detail['token']} and {message['spender']}")
