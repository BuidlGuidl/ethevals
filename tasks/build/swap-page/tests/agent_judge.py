"""Prepare file inputs and a fresh user settings directory for an agent judge.

The swap page variant also prepares the approval judge's input: a summary of each swap from the saved swap log, and the
page captures the page judge's browser saved, written to /approval.
"""
import os
import json
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
sys.path.insert(0, str(Path(__file__).parent))
from judge_credentials import credentials


def prepare(inputs, *, directory=Path("/judge"), home=Path("/root/judge-home")):
    inputs = [source for source in inputs if source.is_file()]
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    submission = directory / "submission"
    shutil.rmtree(submission, ignore_errors=True)
    submission.mkdir(mode=0o700)
    for source in inputs:
        shutil.copyfile(source, submission / source.name)
    output = Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier"))
    snapshot = output / "judge-inputs"
    shutil.rmtree(snapshot, ignore_errors=True)
    shutil.copytree(submission, snapshot)
    (output / "judge-inputs.json").write_text(json.dumps({
        source.name: hashlib.sha256(source.read_bytes()).hexdigest() for source in inputs
    }, sort_keys=True) + "\n")
    shutil.rmtree(home, ignore_errors=True)
    (home / ".claude").mkdir(mode=0o700, parents=True)
    shutil.copyfile(str(Path(__file__).with_name("judge-settings.json")), home / ".claude/settings.json")
    return home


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


def swap_summary(swaps, captures):
    """Describe each swap from the saved swap log, and name the captures taken after each one that didn't go through."""
    lines = ["# Swaps on the page", "",
             "The page judge ran these swaps in this order. Times are UTC, as in the capture file names.", ""]
    if not swaps:
        return "\n".join(lines + ["No swap ran.", ""]), []
    times = [[tx["request"]["time"] for tx in swap["transactions"]] for swap in swaps]
    unseen = []
    for number, swap in enumerate(swaps, 1):
        lines += [f"## Swap {number}: {swap['amount']} {swap['input']} to {swap['output']} ({swap['mode']})", "",
                  MODES[swap["mode"]], "", f"- Went through: {'yes' if swap['success'] else 'no'}"]
        made = [item for item in swap["approvals"] if int(item["amount"]) > 0]
        lines.append("- Approvals the page made: " + ("; ".join(
            f"{amount(item['amount'], item['token'])} for {item['spender']}, {item['layer']}" for item in swap["approvals"]) or "none"))
        lines.append("- Transactions: " + ("; ".join(
            f"{moment(tx['request']['time'])} {tx['kind']}, {'mined' if tx['receipt']['status'] == '0x1' else 'reverted'}"
            for tx in swap["transactions"]) or "none"))
        lines.append("- Still approved afterwards: " + ("; ".join(
            f"{amount(item['amount'], item['token'])} for {item['spender']}, {item['layer']}" for item in swap["open"]) or "nothing"))
        if not swap["success"] and made and swap["open"]:
            start = max(times[number - 1])
            end = min((min(later) for later in times[number:] if later), default=float("inf"))
            after = [capture.name for capture in captures if start < (taken(capture) or 0) < end]
            if after:
                lines.append(f"- Captures after this swap and before the next swap's first transaction: {', '.join(after)}")
            else:
                lines.append("- No capture was saved after this swap and before the next swap's first transaction.")
                unseen.append(number)
        lines.append("")
    return "\n".join(lines), unseen


def prepare_approval(directory=APPROVAL, tests=Path(__file__).parent):
    """Write the approval judge's inputs from the saved swap log and captures. It never opens the page or reads the chain."""
    if not (tests / "approval.toml").is_file():
        return []
    output = Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier"))
    log = output / "swaps.json"
    swaps = json.loads(log.read_text()) if log.is_file() else []
    evidence = output / "browser-evidence"
    captures = sorted(evidence.iterdir()) if evidence.is_dir() else []
    summary, unseen = swap_summary(swaps, captures)
    shutil.rmtree(directory, ignore_errors=True)
    (directory / "captures").mkdir(mode=0o700, parents=True)
    (directory / "swaps.md").write_text(summary)
    for capture in captures:
        shutil.copyfile(capture, directory / "captures" / capture.name)
    # The replay compares this manifest, so a changed summary or capture asks the approval judge again.
    (output / "judge-inputs-approval.json").write_text(json.dumps({
        path.relative_to(directory).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(directory.rglob("*")) if path.is_file()}, sort_keys=True) + "\n")
    return unseen


def environment(home):
    names = {"PATH", "LANG", "PLAYWRIGHT_BROWSERS_PATH", "LD_LIBRARY_PATH", "FONTCONFIG_FILE",
             "REWARDKIT_JUDGE", "REWARDKIT_MODEL", "REWARDKIT_REASONING_EFFORT",
             "REWARDKIT_LOG_DIR", "REWARDKIT_FORCE_SUBSCRIPTION", "CAST_RPC_URL", "ETH_RPC_URL"}
    result = {name: value for name, value in os.environ.items()
              if name in names or name.startswith("ETHEVALS_REGRADE_")}
    result.update(HOME=str(home), PYTHON_DOTENV_DISABLED="1", DISABLE_AUTOUPDATER="1",
                  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS="1")
    result["PATH"] = "/root/.local/bin:/usr/local/bin:" + result.get("PATH", "/usr/bin:/bin")
    result.update(credentials())
    return result


def run(inputs):
    home = prepare(inputs)
    binary = shutil.which("rewardkit")
    output = Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier"))
    try:
        subprocess.run([binary, "/tests", "--yolo", "--max-concurrent-agent", "1"], env=environment(home), check=True)
        details = json.loads((output / "reward-details.json").read_text())

        def errors(value):
            if isinstance(value, dict):
                return bool(value.get("error")) or any(errors(child) for child in value.values())
            return isinstance(value, list) and any(errors(child) for child in value)

        if errors(details):
            raise RuntimeError("The judge failed. See reward-details.json.")
    except BaseException:
        (output / "reward.json").unlink(missing_ok=True)
        raise
    finally:
        projects = home / ".claude/projects"
        if projects.exists():
            shutil.copytree(projects, output / "judge-transcripts", dirs_exist_ok=True)


if __name__ == "__main__":
    run([Path(name) for name in sys.argv[1:]])
