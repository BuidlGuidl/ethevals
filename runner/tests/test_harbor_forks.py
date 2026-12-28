import asyncio
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid

import pytest
import yaml
from ethevals.harbor_tasks import task_host_variables


ROOT = Path(__file__).resolve().parents[2]
IMAGES = ROOT / "runner/ethevals/images"
pytestmark = pytest.mark.docker


def docker(*args):
    return subprocess.run(["docker", *args], check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture(scope="module")
def chain_tools():
    image = "ethevals-harbor-fork-proof:local"
    docker("build", "--target", "tools", "--file", str(IMAGES / "Chain.Dockerfile"),
           "--tag", image, str(IMAGES))
    return image


def test_free_check_keeps_compose_host_values_out_of_main_container(tmp_path, monkeypatch):
    from harbor.environments.docker.docker import DockerEnvironment
    from ethevals.harbor_tasks import free_check

    source = next(path.parent for path in (ROOT / "tasks").glob("*/task.toml")
                  if task_host_variables(path.parent))
    task = tmp_path / source.parent.name / "fork-env"
    shutil.copytree(source, task)
    variables = task_host_variables(task)
    dummy = "http://127.0.0.1:1/offline-fork-url"
    for name in variables:
        monkeypatch.setenv(name, dummy)
    compose = task / "environment/docker-compose.yaml"
    document = yaml.safe_load(compose.read_text())
    for service in document["services"].values():
        if "healthcheck" in service:
            service["healthcheck"].update(interval="1s", retries=1)
    compose.write_text(yaml.safe_dump(document))
    observed = {}
    original = DockerEnvironment._run_docker_compose_command

    async def inspect(self, command, *args, **kwargs):
        try:
            return await original(self, command, *args, **kwargs)
        finally:
            if command[0] == "up":
                for name in document["services"]:
                    listed = await original(self, ["ps", "--all", "--quiet", name])
                    container = json.loads(docker("inspect", listed.stdout.strip()))[0]
                    observed[name] = container["Config"]["Env"]

    monkeypatch.setattr(DockerEnvironment, "_run_docker_compose_command", inspect)
    with pytest.raises(ValueError):
        asyncio.run(free_check([task], tmp_path / "job"))
    (tmp_path / "container-env-proof.json").write_text(json.dumps(observed, indent=2))
    assert any(dummy in value for name, env in observed.items() if name != "main" for value in env)
    assert any(value.startswith("PATH=") for value in observed["main"])
    assert all(dummy not in value and value.split("=", 1)[0] not in variables
               for value in observed["main"])


def test_pinned_fork_keeps_its_secret_out_of_setup_agent_and_logs(tmp_path, monkeypatch, chain_tools):
    name = "harbor-upstream-" + uuid.uuid4().hex[:12]
    docker("network", "create", name)
    try:
        docker("run", "-d", "--name", name, "--network", name, "--network-alias", "upstream",
               "--memory", "256m", "--entrypoint", "anvil", chain_tools,
               "--host", "0.0.0.0", "--chain-id", "8453", "--accounts", "0", "--silent")
        for _ in range(50):
            try:
                docker("exec", name, "cast", "chain-id")
                break
            except subprocess.CalledProcessError:
                time.sleep(0.1)
        docker("exec", name, "cast", "rpc", "anvil_setBalance", "0x0000000000000000000000000000000000001234",
               "0x6124fee993bc0000")
        docker("exec", name, "cast", "rpc", "evm_mine")
        docker("exec", name, "cast", "rpc", "evm_mine")
        docker("exec", name, "cast", "rpc", "anvil_setBalance", "0x0000000000000000000000000000000000001234",
               "0x7ce66c50e2840000")
        docker("exec", name, "cast", "rpc", "evm_mine")
        source = ROOT / "runner/tests/fixtures/harbor/send-six-decimal-token"
        task = tmp_path / source.parent.name / "fork"
        shutil.copytree(source, task)
        (task / "tests/transfer.toml").unlink()
        declaration = task / "task.toml"
        declaration.write_text(declaration.read_text().replace(
            '[verifier.env]\nANTHROPIC_API_KEY = "${ANTHROPIC_API_KEY}"\n', "").replace(
            'verified_transfer = "gate"', 'test_pinned_upstream_state = "gate"'))
        compose = task / "environment/docker-compose.yaml"
        document = yaml.safe_load(compose.read_text())
        document["services"]["chain"]["environment"] = {
            "FORK_RPC_URL": "${ARCHIVE_RPC_URL:?ARCHIVE_RPC_URL is required}", "FORK_BLOCK_NUMBER": "1"}
        document["services"]["chain"]["networks"] = ["default", "upstream"]
        document["networks"] = {"default": {}, "upstream": {"external": True, "name": name}}
        compose.write_text(yaml.safe_dump(document))
        setup = task / "environment/setup/setup.s.sol"
        setup.write_text(setup.read_text().replace("function run() external {", '''function run() external {
        require(!vm.envExists("FORK_RPC_URL"), "setup received the fork secret");
        require(!vm.envExists("ARCHIVE_RPC_URL"), "setup received the host secret");
        require(address(0x1234).balance == 7 ether, "fork uses the pinned upstream state");'''))
        (task / "tests/Pinned.t.sol").write_text('''pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
contract PinnedCheck is Test {
    function test_pinned_upstream_state() public {
        vm.createSelectFork("chain");
        assertEq(address(0x1234).balance, 7 ether, "fork keeps the pinned upstream balance");
    }
}
''')
        (task / "solution/probe.py").write_text('''import json
import os
from pathlib import Path
import urllib.request
context = json.loads(Path("/workspace/chain_context.json").read_text())
payload = {"jsonrpc": "2.0", "id": 1, "method": "anvil_nodeInfo", "params": []}
request = urllib.request.Request(context["rpcUrl"], json.dumps(payload).encode(),
                                 {"Content-Type": "application/json"})
with urllib.request.urlopen(request) as response:
    refusal = json.load(response)
Path("/logs/agent/fork-proof.json").write_text(json.dumps({
    "chain_id": context["chainId"], "rpc_url": context["rpcUrl"],
    "secret_env": sorted(name for name in os.environ if name in {"ARCHIVE_RPC_URL", "FORK_RPC_URL"}),
    "node_info": refusal,
}))
''')
        solve = task / "solution/solve.sh"
        solve.write_text(solve.read_text().replace("set -eu", "set -eu\npython3 /solution/probe.py"))
        marker = "FORK_SECRET_PROBE_94f7"
        monkeypatch.setenv("ARCHIVE_RPC_URL", f"http://upstream:8545/?key={marker}")
        output = tmp_path / "job"
        result = subprocess.run([sys.executable, "-m", "ethevals.cli", "free-check", "--tasks", str(task),
                                 "--output", str(output)], capture_output=True, text=True, timeout=900)
        assert result.returncode == 0, result.stdout + result.stderr
        proof = json.loads(next((output / "oracle").glob("*/agent/fork-proof.json")).read_text())
        assert proof == {"chain_id": 8453, "rpc_url": "http://chain:8545", "secret_env": [],
                         "node_info": {"jsonrpc": "2.0", "id": 1, "error": {
                             "code": -32601, "message": "Method is not allowed."}}}
        for agent, reward in (("oracle", 1), ("nop", 0)):
            trial = next((output / agent).glob("*/result.json"))
            record = json.loads(trial.read_text())
            assert record["verifier_result"]["rewards"] == {"reward": reward}
            checks = json.loads((trial.parent / "verifier/checks.json").read_text())
            assert checks["test_pinned_upstream_state"] == {"passed": True, "reason": "Test passed."}
        assert marker not in result.stdout + result.stderr
        saved = [path.read_bytes() for path in output.rglob("*") if path.is_file()]
        assert saved
        assert all(marker.encode() not in content and b"http://upstream:8545" not in content for content in saved)
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
        docker("network", "rm", name)


FORK_BLOCK_READS = '''import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Barrier, Thread
from urllib.request import Request, urlopen

def rpc(port, method, *params):
    payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    request = Request(f"http://127.0.0.1:{port}", json.dumps(payload).encode(), {"Content-Type": "application/json"})
    with urlopen(request, timeout=10) as response:
        answer = json.load(response)
    return answer.get("result", answer.get("error"))

def ready(port):
    for _ in range(100):
        try:
            return rpc(port, "eth_chainId")
        except OSError:
            time.sleep(0.1)
    raise RuntimeError(f"Nothing answers on port {port}.")

class NumbersOnly(BaseHTTPRequestHandler):
    """An archive node that serves state by block number and refuses block hashes."""
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if b'"blockHash"' in body:
            answer = json.dumps({"jsonrpc": "2.0", "id": json.loads(body)["id"], "error": {
                "code": -32602, "message": "Block hashes are not supported."}}).encode()
        else:
            request = Request("http://127.0.0.1:9000", body, {"Content-Type": "application/json"})
            with urlopen(request, timeout=10) as response:
                answer = response.read()
        self.send_response(200)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, *args):
        pass

accounts = [f"0x{index:040x}" for index in range(0x1000, 0x1011)]
subprocess.Popen(["anvil", "--port", "9000", "--chain-id", "8453", "--accounts", "0", "--silent"])
ready(9000)
for account in accounts:
    rpc(9000, "anvil_setBalance", account, "0x7")
rpc(9000, "evm_mine")
Thread(target=ThreadingHTTPServer(("127.0.0.1", 9001), NumbersOnly).serve_forever, daemon=True).start()
subprocess.Popen([sys.executable, "/opt/rpc_filter.py"],
                 env={**os.environ, "FORK_RPC_URL": "http://127.0.0.1:9001", "FORK_BLOCK_NUMBER": "1"})
ready(8545)
for _ in range(3):
    rpc(8546, "evm_mine")
hardfork = rpc(8546, "anvil_nodeInfo")["hardFork"]
together = Barrier(16)

def read(account):
    together.wait()
    try:
        return rpc(8545, "eth_getBalance", account, "0x1")
    except OSError as error:
        return repr(error)

with ThreadPoolExecutor(16) as pool:
    parallel = list(pool.map(read, accounts[:16]))
try:
    later = rpc(8545, "eth_getBalance", accounts[16], "latest")
except OSError as error:
    later = repr(error)
print(json.dumps({"parallel": parallel, "later": later, "hardfork": hardfork}))
'''


def test_fork_answers_parallel_reads_at_its_fork_block(chain_tools):
    result = subprocess.run(["docker", "run", "--rm", "--network", "none", "--cpus", "1", "--entrypoint", "python3",
                             chain_tools, "-c", FORK_BLOCK_READS], capture_output=True, text=True, timeout=90)
    assert result.returncode == 0, result.stdout + result.stderr
    # Anvil picks another hardfork for Base's chain ID unless the filter names one.
    assert json.loads(result.stdout) == {"parallel": ["0x7"] * 16, "later": "0x7", "hardfork": "Prague"}


def test_anvil_startup_failure_does_not_log_the_upstream_url(chain_tools):
    marker = "FORK_STARTUP_SECRET_19c4"
    result = subprocess.run([
        "docker", "run", "--rm", "--network", "none", "--env", f"FORK_RPC_URL=http://unreachable.invalid/{marker}",
        "--env", "FORK_BLOCK_NUMBER=1", "--entrypoint", "python3", chain_tools, "/opt/rpc_filter.py",
    ], capture_output=True, text=True, timeout=60)
    assert result.returncode != 0
    assert "Anvil exited during startup." in result.stderr
    assert marker not in result.stdout + result.stderr
    assert "unreachable.invalid" not in result.stdout + result.stderr


def test_setup_failure_redacts_output_and_gets_no_fork_secret(tmp_path, chain_tools):
    url = "https://archive.example/setup-secret-probe"
    (tmp_path / "setup").mkdir()
    anvil = tmp_path / "anvil"
    anvil.write_text('''#!/usr/bin/python3
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": "0x1"}).encode())
    def log_message(self, *args):
        pass
HTTPServer(("127.0.0.1", 8546), Handler).serve_forever()
''')
    forge = tmp_path / "forge"
    forge.write_text(f'''#!/bin/sh
test -z "${{FORK_RPC_URL:-}}" || {{ echo "setup received a secret"; exit 3; }}
echo "setup stdout: {url}"
echo "setup stderr: {url}/" >&2
exit 1
''')
    anvil.chmod(0o755)
    forge.chmod(0o755)
    result = subprocess.run([
        "docker", "run", "--rm", "--user", "root", "--env", f"FORK_RPC_URL={url}",
        "--env", "FORK_BLOCK_NUMBER=1", "--volume", f"{tmp_path}:/probe:ro",
        "--volume", f"{tmp_path / 'setup'}:/setup:ro", "--entrypoint", "sh", chain_tools,
        "-c", 'PATH="/probe:$PATH" python3 /opt/start_chain.py',
    ], capture_output=True, text=True, timeout=60)
    assert result.returncode == 1
    assert result.stdout == "setup stdout: <fork rpc>\nsetup stderr: <fork rpc>\n"
    assert "returned non-zero exit status 1" in result.stderr
    assert "setup received a secret" not in result.stdout + result.stderr
    assert "setup-secret-probe" not in result.stdout + result.stderr
