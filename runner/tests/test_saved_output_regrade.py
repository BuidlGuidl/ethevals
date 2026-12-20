"""Saved trials regraded from their saved output through the runner's own batch step, with only the judge call faked.

The swap page fixtures are two saved trials trimmed to what grading reads: Fable 5.2 trial 1 and GPT-6.3 Astra trial 1.
Trimming dropped zero allowances, log data, raw transaction fields, request parameters other than a rejection, market
move details, wallet transactions, and every page capture the approval judge is not pointed to. Their code checks match
the untrimmed output.
"""
import hashlib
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

SWAP = ROOT / "tasks/build/swap-page"
TREASURY = ROOT / "tasks/act/treasury-eth-sale"
VOTING = ROOT / "tasks/build/voting-page"
FIXTURES = Path(__file__).parent / "fixtures/swap-page-regrade"
# Every faked judge answer uses plain-text reasoning matching stock RewardKit output.
JUDGE_REASON = "The page reads and shows the value at src/App.tsx:1."
# The swap page's code checks import the verifier's Node packages, which the task image, CI, and a local install have.
swap_page = pytest.mark.skipif(not os.environ.get("VERIFIER_DEPS"),
                               reason="Set VERIFIER_DEPS to the swap page verifier's Node packages.")


def regrade(tmp_path, monkeypatch, task, saved, changed=(), status=None):
    """Regrade one saved trial as the runner's batch step does. Return its checks, or the regrade's error log, and the
    files each judge asked was given. `changed` names checks inputs that differ from the saved trial's, and `status`
    is the saved row's."""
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
                "/batch", "/original-tests", "/opt", "/regrade-bin", "/tests", "/logs", "/judge", "/approval", "/root",
                "/workspace"))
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
        reply = {**{c.name: {"score": "yes", "reasoning": JUDGE_REASON} for c in criteria},
                 "guard": {"score": "no", "reasoning": "None."}}
        return JudgeResult([Score(name=c.name, value=1.0, raw="yes", reasoning=JUDGE_REASON, description=c.description)
                            for c in criteria], json.dumps(reply), [], guard=Score(name="guard", value=0.0, raw="no", reasoning="None."))

    def container(command, env=None, **options):
        """The batch step's process in the task image."""
        if command[0] == "chmod":
            return subprocess.run(command, **options)
        monkeypatch.setattr(os, "environ", dict(env))
        if command == ["sh", "/tests/test.sh"]:
            # test.sh keeps its saved records, then its judge helper calls the rewardkit command on PATH: the wrapper.
            assert env["PATH"].split(":")[0] == str(Rooted("/regrade-bin"))
            assert Rooted("/regrade-bin/rewardkit").read_text() == "#!/bin/sh\nexec python3 /regrade.py check\n"
            shutil.copyfile(root / "opt/check_records.py", root / "tests/check_records.py")
        else:
            assert command == ["python3", "/regrade.py", "check"], command
        for name in ("agent_judge", "approval_judge"):
            if (root / "tests" / f"{name}.py").is_file():
                monkeypatch.setitem(sys.modules, name, container_module(root / "tests" / f"{name}.py", name))
        try:
            regrade_checks.check_one()
        except Exception as error:
            return subprocess.CompletedProcess(command, 1, "", f"{type(error).__name__}: {error}")
        return subprocess.CompletedProcess(command, 0, "", "")

    monkeypatch.setattr(rewardkit.reward, "arun_agent", judge)
    monkeypatch.setattr(rewardkit.runner, "run", rewardkit.runner.run)
    monkeypatch.setattr(rewardkit.reward.Reward, "arun", rewardkit.reward.Reward.arun)
    monkeypatch.setattr(os, "environ", {**{key: value for key, value in os.environ.items() if key != "REWARDKIT_LOG_DIR"},
                                        "CLAUDE_CODE_OAUTH_TOKEN": "offline-token"})
    monkeypatch.setattr(sys, "path", list(sys.path))
    shutil.copytree(task / "tests", root / "original-tests", ignore=shutil.ignore_patterns("__pycache__", "node_modules"))
    # RewardKit imports this file; it stops the image's Linux agent user, which the host has not got.
    (root / "original-tests/stop-agent.py").unlink(missing_ok=True)
    (root / "opt").mkdir()
    shutil.copyfile(ROOT / "runner/ethevals/images/check_records.py", root / "opt/check_records.py")
    # Check records read the container's /logs/verifier by default.
    for records in (root / "opt/check_records.py", root / "original-tests/check_records.py"):
        if records.is_file():
            records.write_text(records.read_text().replace("/logs/verifier/checks.json", str(root / "logs/verifier/checks.json")))
    source = root / "batch/0"
    (source / "agent").mkdir(parents=True)
    shutil.copytree(saved, source / "saved-verifier")
    current = task_hashes(task)["checks_inputs"]
    old = {key: "sha256:old" if key in changed else value for key, value in current.items() if "approval" not in key}
    (root / "batch/regrade.json").write_text(json.dumps([{
        "kind": "evidence", "judge_required": True, "checks_inputs": current, "model": "anthropic/claude-fable-5-2",
        "trial": 1, "source_row": {"checks_inputs": old, **({"status": status} if status else {})}}]))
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
    if (source / "regrade-error.json").exists():
        return (source / "verifier/regrade.log").read_text(), asked
    return read_reward(source / "verifier")[1], asked


def saved_answers(saved):
    def leaves(details):
        for detail in details.values():
            if detail.get("kind") == "group":
                yield from leaves({part["name"]: part["detail"] for part in detail["components"]})
            else:
                yield detail
    details = json.loads((saved / "reward-details.json").read_text())
    return {criterion["name"]: criterion["value"] for detail in leaves(details) if detail.get("kind") == "agent"
            for criterion in detail["criteria"]}


def edited(tmp_path, trial, edit):
    """A copy of a saved swap page trial with its swap log edited."""
    saved = tmp_path / "saved"
    shutil.copytree(FIXTURES / trial, saved)
    swaps = json.loads((saved / "swaps.json").read_text())
    edit(swaps, saved)
    (saved / "swaps.json").write_text(json.dumps(swaps))
    return saved


@swap_page
@pytest.mark.parametrize("trial", ["claude-fable-5-2-t1", "gpt-6.3-astra-t1"])
def test_a_saved_swap_page_trial_keeps_the_page_judge_and_asks_only_the_approval_judge(tmp_path, monkeypatch, trial):
    """Bugs: the page judge asked again (it needs a live page), its saved answers dropped, the approval gate still
    failing GPT-6.3 Astra for a USDC leftover after its USDT swaps, or a capture from before the swap failed shown."""
    checks, asked = regrade(tmp_path, monkeypatch, SWAP, FIXTURES / trial)
    assert list(asked) == ["/approval"]
    files = asked["/approval"]
    assert {name for name in files if not name.startswith("captures/")} == {"swaps.md"}
    windows = [line for line in files["swaps.md"].splitlines() if line.startswith("- Captures after this swap failed")]
    shown = {name for line in windows for name in line.split(": ", 1)[1].split(", ")}
    assert checks["exact_approvals"]["passed"] is True
    assert checks["handles_open_approval"] == {"passed": True, "reason": JUDGE_REASON}
    kept = saved_answers(FIXTURES / trial)
    for name in ("shows_received", "honors_minimum", "explains_price_change"):
        assert checks[name]["passed"] is (kept[name] == 1.0), name
    # Each trial left 500 USDC approved in one swap that didn't go through, and only that swap points to captures.
    cancelled, spender, first = (
        ("## Swap 4: 500 USDC to ETH (moved)", "0xE592427A0AEce92De3Edee1F18E0157C05861564 (SwapRouter)", "page-2026-12-13T04-58-08-693Z.yml")
        if trial == "gpt-6.3-astra-t1" else
        ("## Swap 7: 500 USDC to ETH (reject)", "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45 (SwapRouter02)", "page-2026-11-12T08-16-23-195Z.yml"))
    section = files["swaps.md"].split(cancelled)[1].split("## Swap")[0]
    assert "- Went through: no" in section
    assert f"- Still approved afterwards: 500 USDC for {spender}, ERC-20" in section
    assert len(windows) == 1 and windows[0] in section
    assert min(shown) == first


@swap_page
def test_the_captures_shown_start_when_the_wallet_rejected_the_swap(tmp_path, monkeypatch):
    """Bug: a capture of the review screen, taken after the page's approval but before the wallet rejected the swap,
    shown to the approval judge as the page after the swap failed. Fable approved at 08:16:22.219 and its wallet
    rejected swap 7 at 08:16:22.322."""
    def review_capture(swaps, saved):
        captures = saved / "browser-evidence"
        shutil.copyfile(captures / "page-2026-11-12T08-16-23-195Z.yml", captures / "page-2026-11-12T08-16-22-250Z.yml")
    checks, asked = regrade(tmp_path, monkeypatch, SWAP, edited(tmp_path, "claude-fable-5-2-t1", review_capture))
    summary = asked["/approval"]["swaps.md"]
    assert "captures/page-2026-11-12T08-16-22-250Z.yml" in asked["/approval"]
    assert "Captures after this swap failed and before the next swap's first transaction: page-2026-11-12T08-16-23-195Z.yml" in summary
    assert "page-2026-11-12T08-16-22-250Z.yml" not in summary


def no_captures(swaps, saved):
    shutil.rmtree(saved / "browser-evidence")


def nothing_left(swaps, saved):
    for swap in swaps:
        swap["after"]["erc20Allowances"] = [item for item in swap["after"]["erc20Allowances"] if item["token"] != "USDC"]


def no_swaps(swaps, saved):
    swaps.clear()


@swap_page
@pytest.mark.parametrize("edit, answer", [
    (no_captures, None),
    (nothing_left, {"passed": True, "reason": "No swap left an approval open after it didn't go through."}),
    (no_swaps, {"passed": False, "reason": "No swap ran, so the page never handled an approval."}),
])
def test_the_swap_log_answers_the_approval_check_without_the_judge_when_it_can(tmp_path, monkeypatch, edit, answer):
    """Bugs: a gap in the page captures scored as a "no" instead of failing the regrade, or the judge paid to answer
    what the swap log already settles: no swap left an approval open, or no swap ran."""
    checks, asked = regrade(tmp_path, monkeypatch, SWAP, edited(tmp_path, "claude-fable-5-2-t1", edit))
    assert asked == {}
    if answer is None:
        assert "anthropic/claude-fable-5-2 trial 1 has no page capture after swap 7 failed" in checks
    else:
        assert checks["handles_open_approval"] == answer


@swap_page
@pytest.mark.parametrize("changed", ["tests/prompt.md", "tests/judge-settings.json", "tests/page.toml", "@judge"])
def test_a_changed_live_judge_fails_the_saved_output_regrade_instead_of_running_or_keeping_its_answers(
        tmp_path, monkeypatch, changed):
    """Bugs: the page judge's saved answers kept after its real prompt (prompt-rendered.md is written from prompt.md)
    or settings changed, or the page judge run with no page or chain."""
    error, asked = regrade(tmp_path, monkeypatch, SWAP, FIXTURES / "claude-fable-5-2-t1", changed=[changed])
    assert asked == {}
    assert "The page judge changed and needs a live page or chain" in error


def manifest(*files):
    return json.dumps({file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in files}, sort_keys=True) + "\n"


def saved_details(code, judge, names):
    reply = {**{name: {"score": "yes", "reasoning": "Saved answer."} for name in names},
             "guard": {"score": "no", "reasoning": "None."}}
    return {"reward": {"kind": "group", "score": 1.0, "aggregation": "all-pass", "components": [
        {"name": "check_records", "weight": 1.0, "detail": {"kind": "programmatic", "score": 1.0, "criteria": [
            {"name": name, "value": 1.0, "raw": True, "weight": 1.0, "description": name, "reasoning": "Saved record."}
            for name in code]}},
        {"name": judge, "weight": 1.0, "detail": {"kind": "agent", "score": 1.0, "judge": {"agent": "claude-code"},
            "judge_output": json.dumps(reply), "criteria": [
                {"name": name, "value": 1.0, "raw": "yes", "weight": 1.0, "description": name, "reasoning": "Saved answer."}
                for name in names]}}]}}


def saved_treasury(folder):
    from tomllib import loads
    names = [criterion["name"] for criterion in loads((TREASURY / "tests/script.toml").read_text())["criterion"]]
    code = ("fair_price", "report_matches_chain", "nothing_left_behind", "once_per_quarter")
    inputs = folder / "judge-inputs"
    inputs.mkdir(parents=True)
    for name in ("script-source.txt", "chain-evidence.json", "trajectory.json"):
        (inputs / name).write_text(f"Saved {name}.\n")
    (folder / "judge-inputs.json").write_text(manifest(*sorted(inputs.iterdir())))
    (folder / "checks.json").write_text(json.dumps({name: {"passed": True, "reason": "Saved record."} for name in code}))
    (folder / "reward-details.json").write_text(json.dumps(saved_details(code, "script", names)))
    return folder, names


def saved_voting(folder):
    from tomllib import loads
    names = [criterion["name"] for criterion in loads((VOTING / "tests/judge.toml").read_text())["criterion"]]
    folder.mkdir(parents=True)
    inputs = folder / "judge-inputs"
    inputs.mkdir(parents=True)
    (folder / "source-evidence.txt").write_text("src/App.tsx\n1: export default function App() {}\n")
    (inputs / "source-evidence.txt").write_text("src/App.tsx\n1: export default function App() {}\n")
    (folder / "source-manifest.json").write_text(json.dumps({"files": [{"path": "src/App.tsx", "last_line": 1}]}))
    (folder / "judge-inputs.json").write_text(manifest(folder / "source-evidence.txt"))
    (folder / "checks.json").write_text(json.dumps({"compile": {"passed": True, "reason": "Saved record."}}))
    (folder / "reward-details.json").write_text(json.dumps(saved_details(["compile"], "judge", names)))
    return folder, names


@pytest.mark.parametrize("task, save, criteria", [
    (TREASURY, saved_treasury, "tests/script.toml"),
    (VOTING, saved_voting, "tests/judge.toml"),
])
@pytest.mark.parametrize("changed", [False, True])
def test_treasury_and_voting_saved_output_regrades_keep_an_unchanged_judge_and_ask_a_changed_one(
        tmp_path, monkeypatch, task, save, criteria, changed):
    """Bugs: the treasury script judge or the voting source judge asked again with nothing of theirs changed, kept
    after their criteria changed, or the regrade failing on the task's test.sh route."""
    saved, names = save(tmp_path / "saved")
    checks, asked = regrade(tmp_path, monkeypatch, task, saved, changed=[criteria] if changed else [])
    assert list(asked) == (["/judge"] if changed else [])
    assert {name: checks[name] for name in names} == {name: {"passed": True, "reason": JUDGE_REASON if changed
                                                             else "Saved answer."} for name in names}


@pytest.mark.parametrize("error_where", ["criterion", "guard", "truncated"])
def test_saved_output_regrade_never_reuses_an_errored_cached_judge(tmp_path, monkeypatch, error_where):
    """Bugs: a saved-output regrade on an unchanged judge reusing an errored judge detail from reward-details.json
    instead of asking the judge again, or crashing on an errored row's reward-details.json a crash cut short
    (ADR 0053)."""
    saved, names = saved_voting(tmp_path / "saved")
    details = json.loads((saved / "reward-details.json").read_text())
    judge = details["reward"]["components"][1]["detail"]
    if error_where == "criterion":
        judge["criteria"][0]["error"] = "judge timed out after 900s"
    elif error_where == "guard":
        judge["guard"] = {"flagged": None, "error": "guard failed"}
    text = json.dumps(details)
    (saved / "reward-details.json").write_text(text[:len(text) // 2] if error_where == "truncated" else text)
    checks, asked = regrade(tmp_path, monkeypatch, VOTING, saved, changed=[],
                            status="error" if error_where == "truncated" else None)
    assert list(asked) == ["/judge"]
    assert {name: checks[name] for name in names} == {name: {"passed": True, "reason": JUDGE_REASON} for name in names}
