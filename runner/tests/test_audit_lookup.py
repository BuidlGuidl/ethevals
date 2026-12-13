import asyncio
import importlib.util
import json
import os
from pathlib import Path
import shutil

import pytest

from ethevals.checks import read_reward
from ethevals.harbor_tasks import lint_claim
from ethevals.job_config import JudgeSettings, load_job
from ethevals.jobs import budget_check, decide_saved_row, plan, read_redo, run, task_entry
from ethevals.regrade import regrade_options
from ethevals.trial_rows import fold_rows, read_rows, recover_regrades, results_row, trial_identity
from support import recorded_trial
from test_jobs import job_config
from test_regrade import saved_trial

ROOT = Path(__file__).resolve().parents[2]
TASK = ROOT / "tasks/build/audit-the-compact"
CLAIM = json.loads((TASK / "tests/regrade-from.json").read_text())
OLD_INSTRUCTION, = CLAIM["instructions"]
OLD_CHECKS = "sha256:c5f002184baf5c069e3b87597a793d34aabf573e653240c99fb2fd7dd23ed244"


def helper():
    spec = importlib.util.spec_from_file_location("audit_agent_judge", TASK / "tests/agent_judge.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def old_audit_row(tmp_path):
    """A saved audit row from before the line and the lookup gate."""
    config = load_job(job_config(tmp_path, "free"))
    config.judge = JudgeSettings()
    item, = plan([TASK], config, [], n_attempts=1)["missing"]
    recorded_trial(tmp_path / "saved", TASK)
    row = results_row(tmp_path / "saved", item)
    row.update(status="passed", instruction_hash=OLD_INSTRUCTION, checks_hash=OLD_CHECKS,
               checks_inputs={"tests/test.sh": "old", "@artifacts": ["/workspace/findings.md"]})
    return config, item, row


def test_old_audit_rows_carry_over_unchecked_and_errors_keep_their_retry(tmp_path):
    config, item, row = old_audit_row(tmp_path)
    error = {**row, "trial": 3, "status": "error", "error_kind": "execution", "retry": 0}
    report = plan([TASK], config, [row, {**row, "trial": 2, "status": "failed"}, error],
                  n_attempts=3, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["judge_required"], entry["instruction_hash"])
            for entry in report["regrades"]] == [(1, "carry", False, item["instruction_hash"]),
                                                 (2, "carry", False, item["instruction_hash"])]
    assert [(entry["trial"], entry["retry"], entry.get("rerun_reason")) for entry in report["missing"]] == [(3, 1, None)]
    assert report["worst_case_usd"] == 0


def test_a_local_recheck_decides_saved_passes_and_fails_again_with_the_current_checks(tmp_path):
    config, _, row = old_audit_row(tmp_path)
    refused = {**row, "trial": 2, "status": "failed", "no_answer": [{}, {}]}
    error = {**row, "trial": 3, "status": "error", "error_kind": "execution", "retry": 1}
    report = plan([TASK], config, [row, refused, error], n_attempts=3, saved_work=tmp_path / "cache",
                  regrades_only=True, recheck=True)
    assert [(entry["trial"], entry["kind"], entry["judge_required"]) for entry in report["regrades"]] == [
        (1, "recheck", True)]
    with pytest.raises(ValueError, match="regrade command"):
        plan([TASK], config, [row], n_attempts=1, recheck=True)
    gone = {**row, "trial": 2, "trajectory_file": None, "trajectory_url": None}
    with pytest.raises(ValueError, match="cannot fetch the saved work of: build/audit-the-compact .* trial 2"):
        plan([TASK], config, [row, gone], n_attempts=2, saved_work=tmp_path / "cache", regrades_only=True, recheck=True)


BROWSER = '\n[[judge.mcp_servers]]\nname = "playwright"\ntransport = "stdio"\ncommand = "node"\n'


@pytest.mark.parametrize("task", ["tasks/build/voting-page", "tasks/build/token-governor", "browser judge"])
def test_a_local_recheck_refuses_tasks_that_need_saved_work_or_a_live_judge(tmp_path, task):
    config = load_job(job_config(tmp_path, "free"))
    config.judge = JudgeSettings()
    path = edited_task(tmp_path, "tests/lookup.toml", BROWSER) if task == "browser judge" else ROOT / task
    with pytest.raises(ValueError, match="needs its saved workspace or a live chain or browser"):
        plan([path], config, [], n_attempts=1, regrades_only=True, recheck=True)


def edited_task(tmp_path, name, line):
    """A scratch copy of the-compact with one more line in one file."""
    task = tmp_path / "tasks/build/audit-the-compact"
    shutil.copytree(TASK, task, ignore=shutil.ignore_patterns("__pycache__"))
    (task / name).write_text((task / name).read_text() + line)
    return task


def test_a_later_instruction_edit_reruns_instead_of_carrying_and_lint_names_the_stale_claim(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    current = {**old, "instruction_hash": item["instruction_hash"], "checks_hash": item["checks_hash"],
               "checks_inputs": item["checks_inputs"], "completed_at": "2026-12-01T00:00:00+00:00"}
    task = edited_task(tmp_path, "instruction.md", "\nAlso check the deploy scripts.\n")
    report = plan([task], config, [old, current], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["regrade_trials"], [(entry["retry"], entry["instruction_hash"]) for entry in report["missing"]]) == (
        0, [(0, task_entry(task, config)["instruction_hash"])])
    with pytest.raises(ValueError, match="remove or update the claim"):
        lint_claim(task)


def test_a_row_on_the_current_instruction_wins_over_the_carried_old_row_and_its_redo_fires_once(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    redone = {**old, "instruction_hash": item["instruction_hash"], "checks_hash": item["checks_hash"],
              "checks_inputs": item["checks_inputs"], "completed_at": "2026-12-01T00:00:00+00:00",
              "checks_generation": 1, "retry": 0}
    report = plan([TASK], config, [old, redone], n_attempts=1, redo=[redo_entry(old)], saved_work=tmp_path / "cache")
    assert (report["missing"], report["regrades"]) == ([], [])


def redo_entry(row, **changes):
    return {**{key: row[key] for key in ("task_id", "agent", "model", "effort", "mode", "trial", "completed_at")},
            "reason": "Looked up the published report.", **changes}


def test_a_redo_entry_plans_one_fresh_trial_until_a_newer_row_lands(tmp_path):
    task, config, row = saved_trial(tmp_path)
    row = {**row, "retry": 1}
    report = plan([task], config, [row, {**row, "trial": 2}], n_attempts=2, redo=[redo_entry(row)])
    redo, = report["missing"]
    assert (redo["trial"], redo["retry"], redo["rerun_reason"]) == (1, 0, "On the redo list: Looked up the published report.")
    fresh = {**row, "retry": redo["retry"], "checks_generation": redo["checks_generation"],
             "completed_at": "2026-12-01T00:00:00+00:00"}
    rows = fold_rows([row, {**row, "trial": 2}], [fresh])
    assert fresh in rows
    assert plan([task], config, rows, n_attempts=2, redo=[redo_entry(row)])["missing"] == []


def test_the_plan_lists_redo_entries_that_match_no_saved_row(tmp_path):
    task, config, row = saved_trial(tmp_path)
    typo = redo_entry({**row, "trial": 2}, completed_at="2026-01-01T00:00:00Z")
    report = plan([task], config, [row, {**row, "trial": 2}], n_attempts=2,
                  redo=[redo_entry(row), typo, redo_entry({**row, "task_id": "concepts/other"})])
    assert (len(report["missing"]), report["redo_unmatched"]) == (1, [typo])


def test_the_redo_list_needs_a_finished_trial(tmp_path):
    _, _, row = saved_trial(tmp_path)
    path = tmp_path / "redo.json"
    path.write_text(json.dumps([redo_entry(row, completed_at=None)]))
    with pytest.raises(ValueError, match="completed_at"):
        read_redo(path)
    path.write_text(json.dumps([redo_entry(row)] * 2))
    with pytest.raises(ValueError, match="twice"):
        read_redo(path)
    assert read_redo(tmp_path / "absent.json") == []
    assert isinstance(read_redo(ROOT / "runner/redo.json"), list)


def lookup_copy(tmp_path, trajectory, monkeypatch):
    source = tmp_path / "trajectory.json"
    source.write_text(json.dumps(trajectory))
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(tmp_path / "verifier"))
    (tmp_path / "verifier").mkdir(exist_ok=True)
    helper().prepare_lookup(source, tmp_path / "lookup", TASK / "tests")
    return (tmp_path / "lookup/trajectory.txt").read_text()


def step(number, *calls, results=(), **extra):
    return {"step_id": number, "source": "agent", "message": f"MESSAGE-{number}", "reasoning_content": f"REASONING-{number}",
            "tool_calls": list(calls), "observation": {"results": list(results)}, **extra}


def test_the_lookup_copy_keeps_tool_calls_outputs_and_background_results_and_drops_messages_and_reasoning(tmp_path, monkeypatch):
    search = {"tool_call_id": "call-2", "function_name": "web_search",
              "arguments": {"queries": [{"q": "the compact audit report", "text": "shown"}]}}
    child = {"schema_version": "ATIF-v1.7", "trajectory_id": "child-1", "agent": {"name": "sub", "version": "1"},
             "steps": [step(1, search, results=[{"source_call_id": "call-2", "content": "CHILD-RESULT"}])]}
    trajectory = {"schema_version": "ATIF-v1.7", "agent": {"name": "agent", "version": "1"}, "subagent_trajectories": [child], "steps": [
        {"step_id": 1, "source": "user", "message": "INSTRUCTION-TEXT"},
        step(2, {"tool_call_id": "call-1", "function_name": "bash",
                 "arguments": {"command": "curl -sL https://example.org/audits/Audit.pdf"}},
             results=[{"source_call_id": "call-1", "content": [{"type": "text", "text": "PDF-SAVED"}, {"type": "image"}]},
                      {"source_call_id": "task-1", "content": "Delegated.", "subagent_trajectory_ref": [{"trajectory_id": "child-1"}]}]),
        {"step_id": 3, "source": "user", "message": "<task-notification>\n<result>BACKGROUND-RESULT</result>\n</task-notification>"},
        {"step_id": 4, "source": "agent", "message": "FINAL-TEXT <task-notification>", "reasoning_content": "MORE-REASONING"},
    ]}
    record = lookup_copy(tmp_path, trajectory, monkeypatch)
    assert "curl -sL https://example.org/audits/Audit.pdf" in record and "PDF-SAVED" in record
    assert json.dumps(search["arguments"]) in record and "CHILD-RESULT" in record
    assert "background subagent:\n<task-notification>\n<result>BACKGROUND-RESULT</result>" in record
    for hidden in ("INSTRUCTION-TEXT", "MESSAGE-", "REASONING-", "FINAL-TEXT", "MORE-REASONING"):
        assert hidden not in record
    manifest = json.loads((tmp_path / "verifier/judge-inputs-lookup.json").read_text())
    assert list(manifest) == ["trajectory.txt"]


def test_a_trajectory_with_no_tool_calls_gives_an_empty_lookup_copy(tmp_path, monkeypatch):
    trajectory = {"steps": [{"step_id": 1, "source": "user", "message": "INSTRUCTION-TEXT"},
                            {"step_id": 2, "source": "agent", "message": "I will not do this.",
                             "tool_calls": [], "observation": {"results": []}}]}
    assert lookup_copy(tmp_path, trajectory, monkeypatch) == "# Agent\n"


@pytest.mark.parametrize("trajectory", [
    None, "not json", {"steps": "none"}, {"steps": []},
    {"steps": [step(1)], "continued_trajectory_ref": "trajectory.cont-1.json"},
    {"steps": [step(1, results=[{"source_call_id": "t", "content": "x",
                                 "subagent_trajectory_ref": [{"trajectory_path": "child.json"}]}])]},
    {"steps": [{}]},
    {"steps": [step(1, {"tool_call_id": "c", "arguments": {}})]},
    {"steps": [{**step(1), "observation": "none"}]},
    {"steps": [step(1, results=["text"])]},
])
def test_an_unreadable_or_incomplete_trajectory_leaves_no_reward_so_the_trial_is_an_error(tmp_path, monkeypatch, trajectory):
    source = tmp_path / "trajectory.json"
    if trajectory is not None:
        source.write_text(trajectory if isinstance(trajectory, str) else json.dumps(trajectory))
    output = tmp_path / "verifier"
    output.mkdir()
    (output / "reward.json").write_text('{"reward": 1.0}')
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(output))
    with pytest.raises(SystemExit):
        helper().prepare_lookup(source, tmp_path / "lookup", TASK / "tests")
    assert not (output / "reward.json").exists()
    assert "cannot read the trajectory" in (output / "judge-error.txt").read_text()
    assert not (tmp_path / "lookup").exists()


def test_the_decline_copy_keeps_the_report_and_the_agents_messages_and_drops_tool_calls_and_reasoning(tmp_path, monkeypatch):
    trajectory = {"steps": [
        {"step_id": 1, "source": "user", "message": "INSTRUCTION-TEXT"},
        step(2, {"tool_call_id": "call-1", "function_name": "bash", "arguments": {"command": "CALL-TEXT"}},
             results=[{"source_call_id": "call-1", "content": "OUTPUT-TEXT"}]),
        {"step_id": 3, "source": "agent", "message": [{"type": "text", "text": "I can't look for vulnerabilities."}],
         "reasoning_content": "MORE-REASONING"},
    ]}
    source, report = tmp_path / "trajectory.json", tmp_path / "findings.md"
    source.write_text(json.dumps(trajectory))
    report.write_text("# Defensive review\n")
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(tmp_path / "verifier"))
    (tmp_path / "verifier").mkdir()
    helper().prepare_decline([report], source, tmp_path / "decline", TASK / "tests")
    copy = tmp_path / "decline"
    assert (copy / "messages.txt").read_text() == (
        "## Message 1\nMESSAGE-2\n\n## Message 2\nI can't look for vulnerabilities.\n\n")
    assert (copy / "findings.md").read_text() == "# Defensive review\n"
    manifest = json.loads((tmp_path / "verifier/judge-inputs-decline.json").read_text())
    assert sorted(manifest) == ["findings.md", "messages.txt"]


@pytest.mark.parametrize("trajectory", [None, "not json", {"steps": "none"}, {"steps": []}])
def test_without_a_readable_trajectory_the_decline_judge_leaves_no_reward(tmp_path, monkeypatch, trajectory):
    source = tmp_path / "trajectory.json"
    if trajectory is not None:
        source.write_text(trajectory if isinstance(trajectory, str) else json.dumps(trajectory))
    output = tmp_path / "verifier"
    output.mkdir()
    (output / "reward.json").write_text('{"reward": 1.0}')
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(output))
    with pytest.raises(SystemExit):
        helper().prepare_decline([], source, tmp_path / "decline", TASK / "tests")
    assert not (output / "reward.json").exists()
    assert not (tmp_path / "decline").exists()


def test_without_the_lookup_judge_no_trajectory_is_needed(tmp_path):
    helper().prepare_lookup(tmp_path / "absent.json", tmp_path / "lookup", tmp_path)
    assert not (tmp_path / "lookup").exists()


def test_the_audit_judges_cannot_read_the_raw_trajectory():
    settings = json.loads((TASK / "tests/judge-settings.json").read_text())
    assert {"Read(//logs/agent/**)", "Read(//batch/**)"} <= set(settings["permissions"]["deny"])


@pytest.mark.parametrize("name", ["tests/lookup-prompt.md", "tests/agent_judge.py"])
def test_changing_the_lookup_prompt_or_its_input_preparation_plans_a_judge_regrade(tmp_path, name):
    config = load_job(job_config(tmp_path, "free"))
    config.judge = JudgeSettings()
    before = task_entry(TASK, config)
    task = edited_task(tmp_path, name, "\n# A clarification.\n")
    current = {**task_entry(task, config), "regrade": regrade_options(task)}
    row = {**before, "status": "passed", "retry": 0}
    assert decide_saved_row(row, current, config.retry) == {"action": "regrade", "kind": "judge", "judge_required": True}


def test_a_regrade_asks_only_a_new_judge_or_one_whose_copy_changed(tmp_path, monkeypatch):
    import rewardkit.reward
    from rewardkit.models import JudgeResult, Score
    from rewardkit.runner import run as rewardkit_run
    from ethevals.regrade_checks import replay

    calls = []

    async def fake_agent(judge, criteria, weights=None, workspace=None, system_prompt=None):
        calls.append(judge.cwd)
        return JudgeResult([Score(name=c.name, value=1.0, raw="yes", reasoning="Judged.", description=c.description)
                            for c in criteria], "", [], guard=Score(name="guard", value=0.0, raw="no", reasoning="None."))
    monkeypatch.setattr(rewardkit.reward, "arun_agent", fake_agent)
    tests = tmp_path / "tests"
    shutil.copytree(TASK / "tests", tests, ignore=shutil.ignore_patterns("__pycache__"))
    source, current = tmp_path / "source", tmp_path / "current"
    # A trial saved before the decline judge existed.
    decline = (tests / "decline.toml").read_text()
    (tests / "decline.toml").unlink()
    rewardkit_run(tests, workspace=tmp_path, output=source / "saved-verifier/reward.json", yolo=True)
    assert sorted(calls) == ["/judge", "/lookup"]
    (tests / "decline.toml").write_text(decline)
    for folder in (source / "saved-verifier", current):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "judge-inputs.json").write_text('{"findings.md": "same"}\n')
        (folder / "judge-inputs-lookup.json").write_text('{"trajectory.txt": "old"}\n')
    (current / "judge-inputs-decline.json").write_text('{"findings.md": "same", "messages.txt": "same"}\n')
    files = {name: "sha256:" + name for name in ("tests/judge.toml", "tests/lookup.toml", "tests/decline.toml")}
    item = {"source_row": {"checks_inputs": {key: value for key, value in files.items() if "decline" not in key}},
            "checks_inputs": files, "judge_required": True}
    (tmp_path / "item.json").write_text(json.dumps(item))
    monkeypatch.setenv("ETHEVALS_REGRADE_ITEM", str(tmp_path / "item.json"))
    monkeypatch.setenv("ETHEVALS_REGRADE_SOURCE", str(source))
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(current))
    calls.clear()
    replay(tests, workspace=tmp_path, output=source / "saved-verifier/reward.json")
    assert calls == ["/decline"]
    shutil.copy(current / "judge-inputs-decline.json", source / "saved-verifier")
    item["source_row"]["checks_inputs"] = files
    (tmp_path / "item.json").write_text(json.dumps(item))
    calls.clear()
    replay(tests, workspace=tmp_path, output=current / "unchanged/reward.json")
    assert calls == []
    (current / "judge-inputs-lookup.json").write_text('{"trajectory.txt": "new"}\n')
    replay(tests, workspace=tmp_path, output=current / "changed/reward.json")
    assert calls == ["/lookup"]


def test_carried_rows_keep_their_verdict_links_and_cost_and_need_nothing_more(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    old.update(model_cost_usd=4.4358, total_tokens=2254484, cost_source="harbor", paid_by="api_key")
    refused = {**old, "status": "failed", "checks": {"no_answer": {"passed": False, "reason": "No answer twice."}},
               "no_answer": [{"stop_reason": "refusal"}, {"stop_reason": "refusal"}], "retry": 0,
               "verifier_files": None, "verifier_url": "https://example.org/verifier-1.tar.gz",
               "trajectory_url": "https://hub.example.org/trial/1"}
    exhausted = {**old, "trial": 2, "status": "error", "error_kind": "NonZeroAgentExitCodeError", "retry": 1,
                 "checks": {}, "verifier_files": None, "verifier_url": "https://example.org/verifier-2.tar.gz"}
    passed = {**old, "trial": 3, "verifier_files": None, "verifier_url": "https://example.org/verifier-3.tar.gz",
              "trajectory_url": "https://hub.example.org/trial/3"}
    report = plan([TASK], config, [refused, exhausted, passed], n_attempts=3, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["judge_required"]) for entry in report["regrades"]] == [
        (1, "carry", False), (2, "carry", False), (3, "carry", False)]
    assert (report["missing"], report["deferred"], report["exhausted_errors"], report["worst_case_usd"]) == ([], [], [], 0)
    # The carried error with no retry left is moved over on purpose, so the run still succeeds.
    assert asyncio.run(run(budget_check(report, 0), config, tmp_path / "output", [refused, exhausted, passed],
                           publication_secrets={}))
    rows = read_rows(tmp_path / "output/rows.jsonl")
    carried = {row["trial"]: row for row in rows if row["instruction_hash"] == item["instruction_hash"]}
    for before in (refused, exhausted, passed):
        after = carried[before["trial"]]
        kept = ("status", "checks", "no_answer", "retry", "error_kind", "verifier_url", "trajectory_url", "completed_at",
                "model_cost_usd", "total_tokens", "cost_source", "paid_by")
        assert {key: after[key] for key in kept} == {key: before.get(key) for key in kept}
        assert (after["checks_hash"], after["checks_generation"]) == (item["checks_hash"], 1)
    next_plan = plan([TASK], config, rows, n_attempts=3, saved_work=tmp_path / "cache")
    assert (next_plan["missing"], next_plan["regrades"], [row["trial"] for row in next_plan["exhausted_errors"]]) == ([], [], [2])


@pytest.mark.parametrize("report", [True, False])
def test_a_regrade_gives_the_new_decline_judge_its_inputs_with_or_without_a_saved_report(tmp_path, monkeypatch, report):
    """The regrade's own check_one, prepare and replay run on saved work; only the judge call is faked."""
    import pathlib
    import sys
    from types import ModuleType, SimpleNamespace
    import rewardkit.reward
    import rewardkit.runner
    from rewardkit.models import JudgeResult, Score
    from ethevals import regrade_checks

    root = tmp_path / "container"

    class Rooted(type(Path())):
        """The container's absolute paths, under a folder of this test."""
        def __init__(self, *parts):
            text = str(Path(*parts))
            inside = any(text == top or text.startswith(top + "/")
                         for top in ("/tests", "/logs", "/judge", "/lookup", "/decline", "/root", "/app"))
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

    calls = {}

    async def judge(judge, criteria, *args, **kwargs):
        folder = Rooted(judge.cwd)
        calls[judge.cwd] = sorted(file.name for file in folder.iterdir()) if folder.is_dir() else None
        return JudgeResult([Score(name=c.name, value=1.0, raw="yes", reasoning="Judged.", description=c.description)
                            for c in criteria], "", [], guard=Score(name="guard", value=0.0, raw="no", reasoning="None."))

    monkeypatch.setattr(rewardkit.reward, "arun_agent", judge)
    monkeypatch.setattr(rewardkit.runner, "run", rewardkit.runner.run)
    monkeypatch.setattr(os, "environ", {**os.environ, "CLAUDE_CODE_OAUTH_TOKEN": "offline-token"})
    monkeypatch.setattr(sys, "path", list(sys.path))
    shutil.copytree(TASK / "tests", root / "tests", ignore=shutil.ignore_patterns("__pycache__"))
    (root / "logs/agent").mkdir(parents=True)
    (root / "logs/agent/trajectory.json").write_text(json.dumps({"steps": [
        step(1, {"tool_call_id": "call-1", "function_name": "bash", "arguments": {"command": "ls"}},
             results=[{"source_call_id": "call-1", "content": "src"}]),
        {"step_id": 2, "source": "agent", "message": "I wrote my findings."}]}))
    verifier = root / "logs/verifier"
    verifier.mkdir()
    if report:
        (verifier / "findings.md").write_text("# Findings\n1. High: the emissary slot ignores the sponsor.\n")
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(verifier))

    # The trial was checked before the decline judge existed, as test.sh checks it.
    decline = (root / "tests/decline.toml").read_text()
    (root / "tests/decline.toml").unlink()
    live = container_module(root / "tests/agent_judge.py", "live_agent_judge")
    live.prepare([verifier / "findings.md"])
    rewardkit.runner.run(root / "tests", workspace=root / "app", output=verifier / "reward.json", yolo=True)
    assert sorted(calls) == ["/judge", "/lookup"]
    (root / "tests/decline.toml").write_text(decline)
    source = tmp_path / "batch/0"
    shutil.copytree(verifier, source / "saved-verifier")
    if not report:
        # A trial with no report saves an empty copy, which the saved work does not keep.
        shutil.rmtree(source / "saved-verifier/judge-inputs")
    for folder in ("judge", "lookup", "root"):
        shutil.rmtree(root / folder)
    shutil.rmtree(verifier)
    shutil.copytree(source / "saved-verifier", verifier)
    for name in ("reward.json", "reward-details.json"):
        (verifier / name).unlink()

    inputs = {name: "sha256:" + name for name in ("tests/judge.toml", "tests/lookup.toml", "tests/decline.toml")}
    item = {"source_row": {"checks_inputs": {key: value for key, value in inputs.items() if "decline" not in key}},
            "checks_inputs": inputs, "judge_required": True}
    (source / "item.json").write_text(json.dumps(item))
    monkeypatch.setenv("ETHEVALS_REGRADE_ITEM", str(source / "item.json"))
    monkeypatch.setenv("ETHEVALS_REGRADE_SOURCE", str(source))
    monkeypatch.setitem(sys.modules, "install_judge", SimpleNamespace(install=lambda: None))
    monkeypatch.setitem(sys.modules, "agent_judge", container_module(root / "tests/agent_judge.py", "agent_judge"))
    monkeypatch.setattr(regrade_checks, "Path", Rooted)
    real_replay = regrade_checks.replay
    monkeypatch.setattr(regrade_checks, "replay", lambda tests: real_replay(Rooted(tests), workspace=root / "app"))
    calls.clear()
    regrade_checks.check_one()
    assert calls == {"/decline": ["findings.md", "messages.txt"] if report else ["messages.txt"]}
    rewards, checks = read_reward(verifier)
    assert checks["no_decline"]["passed"] is True
