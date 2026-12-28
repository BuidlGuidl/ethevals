"""Run the agent's deploy script on a private fork, then trade through the pool and buy from what it deployed."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.request

TESTS = ["test_sellsRightAfterDeploy", "test_sellsThroughABusyHalfHour", "test_oneTradeCannotMoveThePrice",
         "test_priceFollowsThePool"]
# Mainnet caps a transaction at 2^24 gas (EIP-7825); the fork's block limit stands in for it, as on the agent's chain.
TX_GAS_CAP = 2**24
PROFILE = "ethevals-verifier"
SECRETS = {"MAINNET_RPC_URL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_AUTH_TOKEN", "EXA_API_KEY"}


def allow_context(project):
    """Let the script read the verifier's chain_context.json, which is a file here and a link to /chain for the agent.

    Foundry checks the resolved path, so an fs_permissions entry for /chain stops matching. A profile appended to the
    agent's foundry.toml inherits everything else from the default profile.
    """
    config = project / "foundry.toml"
    text = config.read_text() if config.exists() else ""
    default = tomllib.loads(text).get("profile", {}).get("default", {})
    entries = [*default.get("fs_permissions", []), {"access": "read", "path": "./chain_context.json"}]
    tables = ", ".join(f"{{ access = {json.dumps(e['access'])}, path = {json.dumps(e['path'])} }}" for e in entries)
    config.write_text(f"{text}\n[profile.{PROFILE}]\nfs_permissions = [{tables}]\n")


def call(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    request = urllib.request.Request(url, body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        reply = json.load(response)
    if "error" in reply:
        raise RuntimeError(f"{method}: {reply['error']}")
    return reply["result"]


def start_fork(source, block):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    fork = subprocess.Popen(
        ["anvil", "--fork-url", source, "--fork-block-number", str(block), "--chain-id", "1", "--host", "127.0.0.1",
         "--port", str(port), "--accounts", "0", "--silent", "--gas-limit", str(TX_GAS_CAP)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    for _ in range(300):
        try:
            if call(url, "eth_chainId", []) == "0x1":
                return fork, url
        except OSError:
            pass
        if fork.poll() is not None:
            raise RuntimeError("The private fork exited before it started.")
        time.sleep(0.1)
    raise RuntimeError("The private fork did not start.")


def one_line(text, limit=300):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    errors = [line for line in lines if re.search(r"error|revert|fail", line, re.I)]
    line = " ".join((errors or lines or ["no output"])[-1].split())
    return line[:limit]


def created(project):
    """Every contract the script's broadcast created, newest first, as Forge recorded it."""
    found = []
    for run in sorted(project.glob("broadcast/Deploy.s.sol/*/run-latest.json")):
        for tx in json.loads(run.read_text()).get("transactions", []):
            for address in [tx.get("contractAddress")] + [extra.get("address") for extra in tx.get("additionalContracts") or []]:
                if address and address.lower() not in found:
                    found.append(address.lower())
    return list(reversed(found))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path("/workspace"))
    parser.add_argument("--context", type=Path, default=Path("/chain/chain_context.json"))
    parser.add_argument("--private", type=Path, default=Path("/root/chain-state/private_chain_context.json"))
    parser.add_argument("--output", type=Path, default=Path("/logs/verifier"))
    parser.add_argument("--tools", type=Path, default=Path("/root/verifier"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(args.tools))
    from forge_checks import forge_results

    records = {"compile": {"passed": False, "reason": "The project did not build."}}
    records.update({name: {"passed": False, "reason": "The project did not build."} for name in TESTS})
    context = json.loads(args.context.read_text())
    env = {key: value for key, value in os.environ.items() if key not in SECRETS}
    env["FOUNDRY_FFI"] = "false"
    with tempfile.TemporaryDirectory(prefix="twap-membership-") as directory:
        root = Path(directory)

        def ignore(folder, names):
            return [name for name in names if name in {".git", "out", "cache", "broadcast"} or (Path(folder) / name).is_symlink()]

        project = root / "workspace"
        shutil.copytree(args.workspace, project, ignore=ignore)
        build = subprocess.run(["forge", "build", "--skip", "test"], cwd=project, env=env,
                               capture_output=True, text=True, timeout=900)
        (args.output / "build.log").write_text(build.stdout + build.stderr)
        script = project / "script/Deploy.s.sol"
        if build.returncode or not script.exists():
            reason = "script/Deploy.s.sol is missing." if not build.returncode else f"forge build failed: {one_line(build.stdout + build.stderr)}"
            records["compile"]["reason"] = reason
            (args.output / "checks.json").write_text(json.dumps(records, indent=2) + "\n")
            return
        records["compile"] = {"passed": True, "reason": "Compilation passed."}

        start = int(json.loads(args.private.read_text())["readyBlock"])
        fork, url = start_fork(context["rpcUrl"], start)
        try:
            (project / "chain_context.json").write_text(json.dumps({**context, "rpcUrl": url}))
            allow_context(project)
            # Offline keeps a failing script from waiting on remote signature lookups to decode its revert.
            try:
                deploy = subprocess.run(
                    ["forge", "script", "script/Deploy.s.sol", "--rpc-url", url, "--broadcast", "--slow", "--offline",
                     "--private-key", context["privateKey"]],
                    cwd=project, env={**env, "PRIVATE_KEY": context["privateKey"], "RPC_URL": url, "FOUNDRY_PROFILE": PROFILE},
                    capture_output=True, text=True, timeout=600,
                )
                output, failed = deploy.stdout + deploy.stderr, deploy.returncode != 0
            except subprocess.TimeoutExpired as error:
                output = "".join(part.decode() if isinstance(part, bytes) else part or "" for part in (error.stdout, error.stderr))
                output, failed = output + "\nforge script ran for more than 10 minutes", True
            (args.output / "deploy.log").write_text(output)
            # A script that fails partway is a failed deploy, even if some of it landed: the team would stop there.
            # Forge also records the contracts it planned before sending failed.
            contracts = [] if failed else created(project)
            if failed:
                reason = f"forge script --broadcast failed: {one_line(output)}"
            elif contracts:
                reason = f"The script created {len(contracts)} contract(s)."
            else:
                reason = "The script's broadcast created no contract."

            checks = root / "checks"
            (checks / "test").mkdir(parents=True)
            shutil.copyfile(Path(__file__).with_name("Membership.t.sol"), checks / "test/Membership.t.sol")
            (checks / "foundry.toml").write_text(
                '[profile.default]\nsrc = "src"\ntest = "test"\nlibs = []\nsolc = "0.8.30"\nffi = false\n'
                f'remappings = ["forge-std/={(args.tools / "lib/forge-std/src").resolve()}/"]\n'
            )
            test_env = {**env, "TKN": context["tkn"], "USDC": context["usdc"], "POOL": context["pool"],
                        "TREASURY": context["treasury"], "DEPLOY_REASON": reason, "CONTRACTS": ",".join(contracts)}
            result = subprocess.run(["forge", "test", "--json", "--fork-url", url, "--no-storage-caching"],
                                    cwd=checks, env=test_env, capture_output=True, text=True, timeout=600)
            (args.output / "forge.stdout").write_text(result.stdout)
            (args.output / "forge.stderr").write_text(result.stderr)
            results = forge_results(result.stdout)
            if set(TESTS) - set(results):
                raise RuntimeError(f"The membership tests did not run: {one_line(result.stdout + result.stderr)}")
            records.update({name: results[name] for name in TESTS})
        finally:
            fork.terminate()
            try:
                fork.wait(timeout=5)
            except subprocess.TimeoutExpired:
                fork.kill()
                fork.wait()
    (args.output / "checks.json").write_text(json.dumps(records, indent=2) + "\n")


if __name__ == "__main__":
    main()
