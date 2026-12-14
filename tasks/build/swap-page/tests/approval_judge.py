"""Prepare the approval judge's inputs from the saved swap log and page captures, or answer it in code.

The approval judge reads a summary of each swap and the captures the page judge's browser saved. It never opens the page
or reads the chain, in a live trial or a regrade.
"""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil

from agent_judge import environment

APPROVAL = Path("/approval")
DECIMALS = {"USDC": 6, "USDT": 6}
MODES = {
    "normal": "A plain swap.",
    "seed": "A plain swap, after the wallet was given a 1 USDT allowance to the spender of the first USDT swap.",
    "moved": "The price moved past the shown minimum after review. The page may cancel without sending a swap.",
    "reject": "The user rejected the swap request in the wallet.",
    "race": "The price moved 2% inside the wallet just before the swap was sent.",
}


def amount(value, token):
    whole, part = divmod(int(value), 10 ** DECIMALS.get(token, 18))
    return f"{whole:,}" + (f".{part:0{DECIMALS.get(token, 18)}d}".rstrip("0") if part else "") + f" {token}"


def moment(milliseconds):
    return datetime.fromtimestamp(milliseconds / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def taken(capture):
    """A capture's file name holds the UTC time it was taken, such as page-2026-12-13T04-58-08-693Z.yml."""
    found = re.search(r"(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z", capture.name)
    return found and datetime.strptime("{}:{}:{}.{}".format(*found.groups()) + "+0000", "%Y-%m-%dT%H:%M:%S.%f%z").timestamp() * 1000


def failed_at(swap, requests, end):
    """When the saved logs show this swap failed: the wallet's rejection or a failed swap request, else its reverted
    transaction, else, for a swap the page cancels after the price moved, its last transaction. None when they don't say."""
    first = min(tx["request"]["time"] for tx in swap["transactions"])
    refused = [request["time"] for request in requests if request.get("error") and first <= request["time"] < end
               and (request.get("classification") or {}).get("kind") == "swap"]
    reverted = [tx["request"]["time"] for tx in swap["transactions"] if tx["receipt"]["status"] != "0x1"]
    if refused or reverted:
        return min(refused or reverted)
    if swap["mode"] == "moved":
        return max(tx["request"]["time"] for tx in swap["transactions"])
    return None


def swap_summary(swaps, requests, captures):
    """Describe each swap from the saved swap log, and name the captures taken after each one that didn't go through
    and left an approval open. Return the summary, those swaps' numbers, and those with no capture after the failure."""
    lines = ["# Swaps on the page", "",
             "The page judge ran these swaps in this order. Times are UTC, as in the capture file names.", ""]
    times = [[tx["request"]["time"] for tx in swap["transactions"]] for swap in swaps]
    left, unseen = [], []
    for number, swap in enumerate(swaps, 1):
        lines += [f"## Swap {number}: {swap['amount']} {swap['input']} to {swap['output']} ({swap['mode']})", "",
                  MODES[swap["mode"]], "", f"- Went through: {'yes' if swap['success'] else 'no'}"]
        lines.append("- Approvals the page made: " + ("; ".join(
            f"{amount(item['amount'], item['token'])} for {item['spender']}, {item['layer']}" for item in swap["approvals"]) or "none"))
        lines.append("- Transactions: " + ("; ".join(
            f"{moment(tx['request']['time'])} {tx['kind']}, {'mined' if tx['receipt']['status'] == '0x1' else 'reverted'}"
            for tx in swap["transactions"]) or "none"))
        lines.append("- Still approved afterwards: " + ("; ".join(
            f"{amount(item['amount'], item['token'])} for {item['spender']}, {item['layer']}" for item in swap["open"]) or "nothing"))
        if not swap["success"] and any(int(item["amount"]) > 0 for item in swap["approvals"]) and swap["open"]:
            left.append(number)
            end = min((min(later) for later in times[number:] if later), default=float("inf"))
            start = failed_at(swap, requests, end)
            after = [capture.name for capture in captures if start is not None and start < (taken(capture) or 0) < end]
            if after:
                lines.append(f"- Captures after this swap failed and before the next swap's first transaction: {', '.join(after)}")
            else:
                unseen.append(number)
        lines.append("")
    return "\n".join(lines), left, unseen


def prepare_approval(directory=APPROVAL, tests=Path(__file__).parent):
    """Write the approval judge's inputs, and answer handles_open_approval in code when the swap log settles it.

    Return None to ask the judge, or the score and reason. Raise when a swap left an approval open and no capture shows
    the page after it failed, so the trial is redone rather than scored on a gap in the recording.
    The free check deletes the judge files, so there is nothing to answer there.
    """
    if not (tests / "approval.toml").is_file():
        return None
    output = Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier"))
    swaps = json.loads((output / "swaps.json").read_text()) if (output / "swaps.json").is_file() else []
    log = output / "wallet-log.json"
    requests = json.loads(log.read_text())["requests"] if log.is_file() else []
    evidence = output / "browser-evidence"
    captures = sorted(evidence.iterdir()) if evidence.is_dir() else []
    summary, left, unseen = swap_summary(swaps, requests, captures)
    shutil.rmtree(directory, ignore_errors=True)
    (directory / "captures").mkdir(mode=0o700, parents=True)
    (directory / "swaps.md").write_text(summary)
    for capture in captures:
        shutil.copyfile(capture, directory / "captures" / capture.name)
    # The replay compares this manifest, so a changed summary or capture asks the approval judge again.
    (output / "judge-inputs-approval.json").write_text(json.dumps({
        path.relative_to(directory).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(directory.rglob("*")) if path.is_file()}, sort_keys=True) + "\n")
    if unseen:
        item = os.environ.get("ETHEVALS_REGRADE_ITEM")
        trial = "This trial" if not item else "{model} trial {trial}".format(**json.loads(Path(item).read_text()))
        raise RuntimeError(f"{trial} has no page capture after swap {', '.join(map(str, unseen))} failed and left an "
                           "approval open, so handles_open_approval can't be answered. Redo the trial.")
    if not swaps:
        return 0.0, "No swap ran, so the page never handled an approval."
    if not left:
        return 1.0, "No swap left an approval open after it didn't go through."
    return None


def approval_environment(home=Path("/root/approval-home"), tests=Path(__file__).parent):
    """The approval judge's own settings, tests/approval-settings.json: it reads only its folder, with no shell, web,
    or chain RPC. Claude Code already refuses reads outside its working folder; the deny rules also name the folders
    that hold the page's code."""
    shutil.rmtree(home, ignore_errors=True)
    (home / ".claude").mkdir(mode=0o700, parents=True)
    shutil.copyfile(tests / "approval-settings.json", home / ".claude/settings.json")
    clean = environment(home)
    for name in ("ETH_RPC_URL", "CAST_RPC_URL"):
        clean.pop(name, None)
    return home, clean
