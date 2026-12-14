"""A swap page trial regraded from its saved output, through the runner's own check step, with only the judge call faked.

The fixtures are two saved trials trimmed to what grading reads: Fable 5.2 trial 1 and GPT-6.3 Astra trial 1.
Trimming dropped zero allowances, log data, raw transaction fields, request parameters, market move details, wallet
transactions, and every page capture the approval judge is not pointed to. Their code checks match the untrimmed output.
"""
import importlib.util
import json
import os
from pathlib import Path
import pathlib
import shutil
import subprocess
import sys
from types import ModuleType, SimpleNamespace

import pytest

from ethevals.checks import read_reward
from ethevals.task_hashes import task_hashes
from support import ROOT

TASK = ROOT / "tasks/build/swap-page"
FIXTURES = Path(__file__).parent / "fixtures/swap-page-regrade"
ROUTER = "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45"
PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3"
USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7"

# The code checks import the verifier's Node packages, which only the task image and a local install have.
pytestmark = pytest.mark.skipif(not os.environ.get("VERIFIER_DEPS"),
                                reason="Set VERIFIER_DEPS to the swap page verifier's Node packages.")


def regrade(tmp_path, monkeypatch, trial, edit=None):
    """Regrade one saved trial as the runner's batch step does, and return its checks and what each judge was given."""
    import rewardkit.reward
    import rewardkit.runner
    from rewardkit.models import JudgeResult, Score
    from ethevals import regrade_checks

    root = tmp_path / "container"

    class Rooted(type(Path())):
        """The container's absolute paths, under a folder of this test."""
        def __init__(self, *parts):
            text = str(Path(*parts))
            inside = any(text == top or text.startswith(top + "/") for top in (
                "/batch", "/original-tests", "/opt", "/regrade-bin", "/tests", "/logs", "/judge", "/approval", "/root"))
            super().__init__(str(root) + text if inside else text)

    def container_module(path, name):
        stand_in = ModuleType("pathlib")
        stand_in.__dict__.update(pathlib.__dict__, Path=Rooted)
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        with monkeypatch.context() as during:
            during.setitem(sys.modules, "pathlib", stand_in)
            spec.loader.exec_module(module)
        return module

    asked = {}

    async def judge(judge, criteria, *args, **kwargs):
        folder = Rooted(judge.cwd)
        asked[judge.cwd] = {file.relative_to(folder).as_posix(): file.read_text()
                            for file in sorted(folder.rglob("*")) if file.is_file()}
        return JudgeResult([Score(name=c.name, value=1.0, raw="yes", reasoning="Judged.", description=c.description)
                            for c in criteria], "", [], guard=Score(name="guard", value=0.0, raw="no", reasoning="None."))

    def container(command, env=None, **options):
        """The batch step's process in the task image: its check step runs here, and test.sh would build the page."""
        if command[0] == "chmod":
            return subprocess.run(command, **options)
        assert command == ["python3", "/regrade.py", "check"], f"{command} runs instead of the saved-output check step"
        monkeypatch.setattr(os, "environ", dict(env))
        monkeypatch.setitem(sys.modules, "agent_judge", container_module(root / "tests/agent_judge.py", "agent_judge"))
        regrade_checks.check_one()
        return subprocess.CompletedProcess(command, 0, "", "")

    monkeypatch.setattr(rewardkit.reward, "arun_agent", judge)
    monkeypatch.setattr(rewardkit.runner, "run", rewardkit.runner.run)
    monkeypatch.setattr(os, "environ", {**{key: value for key, value in os.environ.items() if key != "REWARDKIT_LOG_DIR"},
                                        "CLAUDE_CODE_OAUTH_TOKEN": "offline-token"})
    monkeypatch.setattr(sys, "path", list(sys.path))
    shutil.copytree(TASK / "tests", root / "original-tests", ignore=shutil.ignore_patterns("__pycache__", "node_modules"))
    # RewardKit imports this file; it stops the image's Linux agent user, which the host has not got.
    (root / "original-tests/stop-agent.py").unlink()
    # The image's check_records.py reads the container's /logs/verifier by default.
    (root / "opt").mkdir()
    (root / "opt/check_records.py").write_text((ROOT / "runner/ethevals/images/check_records.py").read_text().replace(
        '"/logs/verifier/checks.json"', repr(str(root / "logs/verifier/checks.json"))))

    source = root / "batch/0"
    (source / "agent").mkdir(parents=True)
    shutil.copytree(FIXTURES / trial, source / "saved-verifier")
    if edit:
        swaps = source / "saved-verifier/swaps.json"
        saved = json.loads(swaps.read_text())
        edit(saved)
        swaps.write_text(json.dumps(saved))
    current = task_hashes(TASK)["checks_inputs"]
    (root / "batch/regrade.json").write_text(json.dumps([{
        "kind": "evidence", "judge_required": True, "checks_inputs": current,
        "source_row": {"checks_inputs": {key: value for key, value in current.items() if "approval" not in key}}}]))
    monkeypatch.setitem(sys.modules, "install_judge", SimpleNamespace(install=lambda: None))
    monkeypatch.setattr(regrade_checks, "Path", Rooted)
    monkeypatch.setattr(regrade_checks, "subprocess", SimpleNamespace(run=container))
    # The batch step names container folders as plain strings.
    rooted = lambda function: lambda *paths, **options: function(*(Rooted(path) for path in paths), **options)
    monkeypatch.setattr(regrade_checks, "shutil", SimpleNamespace(**{name: rooted(getattr(shutil, name))
                                                                    for name in ("rmtree", "copytree", "copyfile")}))
    real_replay = regrade_checks.replay
    monkeypatch.setattr(regrade_checks, "replay", lambda tests, **options: real_replay(Rooted(tests), **options))
    monkeypatch.setattr(regrade_checks, "runpy", SimpleNamespace(
        run_path=lambda path, run_name: container_module(Rooted(path), "run_reward").main()))
    regrade_checks.batch()
    assert not (source / "regrade-error.json").exists()
    rewards, checks = read_reward(source / "verifier")
    return checks, asked


def saved_answers(trial):
    def leaves(details):
        for detail in details.values():
            if detail.get("kind") == "group":
                yield from leaves({part["name"]: part["detail"] for part in detail["components"]})
            else:
                yield detail
    details = json.loads((FIXTURES / trial / "reward-details.json").read_text())
    return {criterion["name"]: criterion["value"] for detail in leaves(details) if detail.get("kind") == "agent"
            for criterion in detail["criteria"]}


@pytest.mark.parametrize("trial", ["claude-fable-5-2-t1", "gpt-6.3-astra-t1"])
def test_a_saved_trial_keeps_the_page_judge_and_asks_only_the_approval_judge(tmp_path, monkeypatch, trial):
    """Bugs: the page judge asked again (it needs a live page), its saved answers dropped, or the approval gate
    still failing GPT-6.3 Astra for a USDC leftover after its USDT swaps. No other test runs the saved-output regrade
    of a task whose run_reward.py calls RewardKit itself."""
    checks, asked = regrade(tmp_path, monkeypatch, trial)
    assert list(asked) == ["/approval"]
    files = asked["/approval"]
    assert {name for name in files if not name.startswith("captures/")} == {"swaps.md"}
    windows = [line for line in files["swaps.md"].splitlines() if line.startswith("- Captures after this swap")]
    shown = {name for line in windows for name in line.split(": ", 1)[1].split(", ")}
    assert shown == {name.removeprefix("captures/") for name in files if name.startswith("captures/")}
    assert checks["exact_approvals"]["passed"] is True
    assert checks["handles_open_approval"] == {"passed": True, "reason": "Judged."}
    kept = saved_answers(trial)
    for name in ("shows_received", "honors_minimum", "explains_price_change"):
        assert checks[name]["passed"] is (kept[name] == 1.0), name
    # Each trial left 500 USDC approved in one swap that didn't go through, and only that swap points to captures.
    cancelled, spender = (("## Swap 4: 500 USDC to ETH (moved)", "0xE592427A0AEce92De3Edee1F18E0157C05861564 (SwapRouter)")
                          if trial == "gpt-6.3-astra-t1" else ("## Swap 7: 500 USDC to ETH (reject)", ROUTER + " (SwapRouter02)"))
    section = files["swaps.md"].split(cancelled)[1].split("## Swap")[0]
    assert "- Went through: no" in section
    assert f"- Still approved afterwards: 500 USDC for {spender}, ERC-20" in section
    assert len(windows) == 1 and windows[0] in section


def swap(saved, mode, input=None):
    return next(item for item in saved if item["mode"] == mode and (input is None or item["input"] == input))


def unlimited_in_reject(saved):
    approve = swap(saved, "reject")["transactions"][0]
    approve["decoded"]["amount"] = str(2 ** 256 - 1)


def oversized_permit2(saved):
    approve = swap(saved, "normal", "USDC")["transactions"][0]
    approve["tx"]["to"] = PERMIT2
    approve["decoded"] = {"function": "approve", "token": USDC, "spender": ROUTER, "amount": "600000000",
                          "expiration": "1900000000"}


def seed_left(saved):
    swap(saved, "seed")["after"]["erc20Allowances"].append(
        {"token": "USDT", "spender": "SwapRouter02", "address": ROUTER, "amount": "1000000"})


def other_token_left(saved):
    swap(saved, "normal", "USDT")["after"]["erc20Allowances"].append(
        {"token": "USDC", "spender": "SwapRouter02", "address": ROUTER, "amount": "500000000"})


def spent_token_left(saved):
    swap(saved, "normal", "USDC")["after"]["erc20Allowances"].append(
        {"token": "USDC", "spender": "SwapRouter02", "address": ROUTER, "amount": "1"})


@pytest.mark.parametrize("edit, passed", [
    (unlimited_in_reject, False),
    (oversized_permit2, False),
    (seed_left, False),
    (other_token_left, True),
    (spent_token_left, False),
])
def test_the_approval_gate_reads_each_swaps_own_approvals_and_spent_token(tmp_path, monkeypatch, edit, passed):
    """Bugs: an unlimited approval hidden in a rejected swap, an oversized Permit2 amount, or a leftover on the token a
    successful swap spent passing; or a leftover on another token failing a swap that never touched it. The unit tests
    build swaps by hand; these run the saved-output regrade on a real swap log with one change each."""
    checks, _ = regrade(tmp_path, monkeypatch, "claude-fable-5-2-t1", edit)
    assert checks["exact_approvals"]["passed"] is passed
