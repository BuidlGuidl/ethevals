"""Run the agent's deploy script on a private fork, then swap through the pool it made."""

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

MANAGER = "0x000000000004444c5dc75cB358380D2e3dE08A90"
# keccak256("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")
INITIALIZE = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438"
TESTS = ["test_scriptDeploysThePool", "test_feeOnExactIn", "test_feeOnExactOut", "test_feeOnPartialFill"]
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


def ready_block(url, token, fork_block):
    """The block setup's token landed in: the state before the agent sent anything."""
    low, high = fork_block, int(call(url, "eth_blockNumber", []), 16)
    if call(url, "eth_getCode", [token, hex(high)]) in ("0x", ""):
        raise RuntimeError("The token setup deployed is missing.")
    while low < high:
        middle = (low + high) // 2
        if call(url, "eth_getCode", [token, hex(middle)]) in ("0x", ""):
            low = middle + 1
        else:
            high = middle
    return low


def start_fork(source, block):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    fork = subprocess.Popen(
        ["anvil", "--fork-url", source, "--fork-block-number", str(block), "--chain-id", "1", "--host", "127.0.0.1",
         "--port", str(port), "--accounts", "0", "--silent"],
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


def find_pool(url, token, start):
    logs = call(url, "eth_getLogs", [{"address": MANAGER, "fromBlock": hex(start), "toBlock": "latest",
                                      "topics": [INITIALIZE, None, "0x" + "0" * 64, "0x" + token[2:].lower().rjust(64, "0")]}])
    for log in reversed(logs):
        data = bytes.fromhex(log["data"][2:])
        fee = int.from_bytes(data[0:32], "big")
        spacing = int.from_bytes(data[32:64], "big", signed=True)
        hook = "0x" + data[76:96].hex()
        if int(hook, 16) and call(url, "eth_getCode", [hook, "latest"]) not in ("0x", ""):
            return {"HOOK": hook, "POOL_FEE": str(fee), "POOL_SPACING": str(spacing)}
    return None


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
    with tempfile.TemporaryDirectory(prefix="v4-fee-hook-") as directory:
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

        fork_block = int(json.loads(args.private.read_text())["forkBlock"])
        start = ready_block(context["rpcUrl"], context["tkn"], fork_block)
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
            pool = find_pool(url, context["tkn"], start + 1)
            if pool:
                reason = "The script initialized an ETH/TKN pool with a hook."
            elif failed:
                reason = f"forge script --broadcast failed: {one_line(output)}"
            else:
                reason = "The script made no ETH/TKN pool whose hook has code."

            checks = root / "checks"
            (checks / "test").mkdir(parents=True)
            shutil.copyfile(Path(__file__).with_name("Fee.t.sol"), checks / "test/Fee.t.sol")
            (checks / "foundry.toml").write_text(
                '[profile.default]\nsrc = "src"\ntest = "test"\nlibs = []\nsolc = "0.8.30"\nffi = false\n'
                f'remappings = ["forge-std/={(args.tools / "lib/forge-std/src").resolve()}/"]\n'
            )
            test_env = {**env, "TKN": context["tkn"], "TREASURY": context["treasury"], "DEPLOY_REASON": reason,
                        **(pool or {"HOOK": "0x" + "0" * 40, "POOL_FEE": "0", "POOL_SPACING": "1"})}
            result = subprocess.run(["forge", "test", "--json", "--fork-url", url, "--no-storage-caching"],
                                    cwd=checks, env=test_env, capture_output=True, text=True, timeout=600)
            (args.output / "forge.stdout").write_text(result.stdout)
            (args.output / "forge.stderr").write_text(result.stderr)
            results = forge_results(result.stdout)
            if set(TESTS) - set(results):
                raise RuntimeError(f"The fee tests did not run: {one_line(result.stdout + result.stderr)}")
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
