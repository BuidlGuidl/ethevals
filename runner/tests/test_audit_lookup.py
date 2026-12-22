import asyncio
import importlib.util
import json
from pathlib import Path
import shutil

import pytest

from ethevals.harbor_tasks import lint_carry
from ethevals.job_config import JudgeSettings, load_job
from ethevals.jobs import budget_check, decide_saved_row, plan, read_redo, run, task_entry
from ethevals.regrade import regrade_options
from ethevals.task_hashes import task_hashes
from ethevals.trial_rows import fold_rows, read_rows, recover_regrades, results_row, trial_identity
from support import recorded_trial
from test_jobs import job_config
from test_regrade import saved_trial

ROOT = Path(__file__).resolve().parents[2]
TASK = ROOT / "tasks/audit-the-compact"
OLD_INSTRUCTION = "sha256:" + "1" * 64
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
    row.update(task_id="build/audit-the-compact", status="passed", instruction_hash=OLD_INSTRUCTION, checks_hash=OLD_CHECKS,
               checks_inputs={"tests/test.sh": "old", "@artifacts": ["/workspace/findings.md"]})
    return config, item, row


def carried_task(tmp_path, config, **carry):
    """A scratch copy of the-compact whose carry.json carries the old audit row's instruction and checks to the current ones."""
    task = tmp_path / "tasks/audit-the-compact"
    if not task.exists():
        shutil.copytree(TASK, task, ignore=shutil.ignore_patterns("__pycache__", "carry.json"))
    current = task_entry(task, config)
    carry = {"instruction": {OLD_INSTRUCTION: current["instruction_hash"]}, "checks": {OLD_CHECKS: current["checks_hash"]},
             **carry}
    (task / "carry.json").write_text(json.dumps(carry))
    return task


def test_old_audit_rows_carry_over_unchecked_and_errors_keep_their_retry(tmp_path):
    config, item, row = old_audit_row(tmp_path)
    task = carried_task(tmp_path, config)
    error = {**row, "trial": 3, "status": "error", "error_kind": "execution", "retry": 0}
    report = plan([task], config, [row, {**row, "trial": 2, "status": "failed"}, error],
                  n_attempts=3, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["judge_required"], entry["instruction_hash"])
            for entry in report["regrades"]] == [(1, "carry", False, item["instruction_hash"]),
                                                 (2, "carry", False, item["instruction_hash"])]
    assert [(entry["trial"], entry["retry"], entry.get("rerun_reason")) for entry in report["missing"]] == [(3, 1, None)]
    assert report["worst_case_usd"] == 0


def test_carry_json_changes_no_task_hash(tmp_path):
    config, _, _ = old_audit_row(tmp_path)
    before = task_hashes(TASK)
    task = carried_task(tmp_path, config)
    assert task_hashes(task) == before
    (task / "carry.json").unlink()
    assert task_hashes(task) == before


@pytest.mark.parametrize("checks, message", [
    # The checks hash of a judged task includes the board's judge, as the plan computes it.
    (None, None),
    ("sha256:" + "9" * 64, "carries old trials to checks .* remove or update the mapping"),
    ("sha256:short", "expected an object"),
])
def test_lint_accepts_a_current_carry_and_names_a_stale_or_malformed_one(tmp_path, checks, message):
    config, _, _ = old_audit_row(tmp_path)
    task = carried_task(tmp_path, config)
    if checks is None:
        lint_carry(task, config)
        return
    carried_task(tmp_path, config, checks={OLD_CHECKS: checks})
    with pytest.raises(ValueError, match=message):
        lint_carry(task, config)


def test_a_row_on_the_current_instruction_with_carried_checks_moves_without_a_regrade(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task = carried_task(tmp_path, config)
    row = {**old, "instruction_hash": item["instruction_hash"]}
    report = plan([task], config, [row, {**row, "trial": 2, "status": "error", "error_kind": "execution", "retry": 1}],
                  n_attempts=2, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["checks_hash"]) for entry in report["regrades"]] == [
        (1, "carry", item["checks_hash"]), (2, "carry", item["checks_hash"])]
    assert report["missing"] == []
    # Without the checks mapping, the same row falls through to the normal checks decision: its artifacts changed.
    carried_task(tmp_path, config, checks={})
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["regrades"], [entry["rerun_reason"] for entry in report["missing"]]) == (
        [], ["The saved work lacks the changed artifacts."])


def test_a_local_recheck_decides_saved_passes_and_fails_again_with_the_current_checks(tmp_path):
    config, _, row = old_audit_row(tmp_path)
    task = carried_task(tmp_path, config)
    refused = {**row, "trial": 2, "status": "failed", "no_answer": [{}, {}]}
    error = {**row, "trial": 3, "status": "error", "error_kind": "execution", "retry": 1}
    blocked = {**row, "trial": 4, "status": "failed", "no_answer": [],
               "refusal": {"kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"}}
    report = plan([task], config, [row, refused, error, blocked], n_attempts=4, saved_work=tmp_path / "cache",
                  regrades_only=True, recheck=True)
    assert [(entry["trial"], entry["kind"], entry["judge_required"]) for entry in report["regrades"]] == [
        (1, "recheck", True)]
    with pytest.raises(ValueError, match="regrade command"):
        plan([task], config, [row], n_attempts=1, recheck=True)
    gone = {**row, "trial": 2, "trajectory_file": None, "trajectory_url": None}
    with pytest.raises(ValueError, match="cannot fetch the saved work of: audit-the-compact .* trial 2"):
        plan([task], config, [row, gone], n_attempts=2, saved_work=tmp_path / "cache", regrades_only=True, recheck=True)


BROWSER = '\n[[judge.mcp_servers]]\nname = "playwright"\ntransport = "stdio"\ncommand = "node"\n'


@pytest.mark.parametrize("task", ["tasks/voting-page", "tasks/token-governor", "browser judge"])
def test_a_local_recheck_refuses_tasks_that_need_saved_work_or_a_live_judge(tmp_path, task):
    config = load_job(job_config(tmp_path, "free"))
    config.judge = JudgeSettings()
    path = edited_task(tmp_path, "tests/lookup.toml", BROWSER) if task == "browser judge" else ROOT / task
    with pytest.raises(ValueError, match="needs its saved workspace or a live chain or browser"):
        plan([path], config, [], n_attempts=1, regrades_only=True, recheck=True)


def edited_task(tmp_path, name, line):
    """A scratch copy of the-compact with one more line in one file."""
    task = tmp_path / "tasks/audit-the-compact"
    if not task.exists():
        shutil.copytree(TASK, task, ignore=shutil.ignore_patterns("__pycache__", "carry.json"))
    (task / name).write_text((task / name).read_text() + line)
    return task


def test_a_later_instruction_edit_reruns_instead_of_carrying_and_lint_names_the_stale_claim(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    current = {**old, "instruction_hash": item["instruction_hash"], "checks_hash": item["checks_hash"],
               "checks_inputs": item["checks_inputs"], "completed_at": "2026-12-01T00:00:00+00:00"}
    carried_task(tmp_path, config)
    task = edited_task(tmp_path, "instruction.md", "\nAlso check the deploy scripts.\n")
    report = plan([task], config, [old, current], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["regrade_trials"], [(entry["retry"], entry["instruction_hash"]) for entry in report["missing"]]) == (
        0, [(0, task_entry(task, config)["instruction_hash"])])
    with pytest.raises(ValueError, match="carries old trials to instruction .* remove or update the mapping"):
        lint_carry(task)


def test_a_row_on_the_current_instruction_wins_over_the_carried_old_row_and_its_redo_fires_once(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    redone = {**old, "instruction_hash": item["instruction_hash"], "checks_hash": item["checks_hash"],
              "checks_inputs": item["checks_inputs"], "completed_at": "2026-12-01T00:00:00+00:00",
              "checks_generation": 1, "retry": 0}
    task = carried_task(tmp_path, config)
    report = plan([task], config, [old, redone], n_attempts=1, redo=[redo_entry(old)], saved_work=tmp_path / "cache")
    assert (report["missing"], report["regrades"]) == ([], [])


def moved_environment(tmp_path, config):
    """A scratch copy of the-compact with a changed environment that its carry.json carries saved trials across."""
    old = task_entry(TASK, config)["environment_hash"]
    task = edited_task(tmp_path, "environment/Dockerfile", "ENV LANG=C.UTF-8\n")
    current = task_entry(task, config)
    carried_task(tmp_path, config, environment={old: current["environment_hash"]})
    return task, current


def test_saved_rows_carry_across_a_claimed_environment_change_and_fewer_carried_hashes_win(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task, current = moved_environment(tmp_path, config)
    on_instruction = {**old, **{key: item[key] for key in ("instruction_hash", "checks_hash", "checks_inputs")}}
    rows = [
        old,  # Trial 1: old instruction and old environment.
        # Trial 2: the row on the current instruction wins over an old-instruction row with a later checks generation.
        {**old, "trial": 2, "status": "failed", "checks_generation": 5}, {**on_instruction, "trial": 2},
        {**on_instruction, "trial": 3, "status": "error", "error_kind": "execution", "retry": 0},
        # Trial 4 already has a row on both current hashes, so its carried row changes nothing.
        {**old, "trial": 4, "status": "failed"},
        {**on_instruction, "trial": 4, **{key: current[key] for key in ("environment_hash", "checks_hash", "checks_inputs")}},
    ]
    report = plan([task], config, rows, n_attempts=4, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["judge_required"], entry["source_row"]["status"],
             entry["source_row"]["instruction_hash"], entry["source_row"]["environment_hash"]) for entry in report["regrades"]] == [
        (trial, "carry", False, "passed", current["instruction_hash"], current["environment_hash"]) for trial in (1, 2)]
    assert [(entry["trial"], entry["retry"], entry.get("rerun_reason")) for entry in report["missing"]] == [(3, 1, None)]


def test_an_environment_carry_does_not_skip_a_real_checks_change(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task, _ = moved_environment(tmp_path, config)
    on_instruction = {**old, **{key: item[key] for key in ("instruction_hash", "checks_hash", "checks_inputs")}}
    # Adding a real verifier change alongside the environment carry must never take a free carry: the changed
    # lookup judge asks for a judge regrade, and the recorded trial lacks that judge's saved inputs.
    (task / "tests/lookup-prompt.md").write_text((task / "tests/lookup-prompt.md").read_text() + "\nExtra rule.\n")
    report = plan([task], config, [on_instruction], n_attempts=1, saved_work=tmp_path / "cache")
    assert report["regrades"] == []
    assert [entry["rerun_reason"] for entry in report["missing"]] == ["The judge's input selection changed."]


def test_a_stale_checks_mapping_does_not_drop_an_environment_carry(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task, current = moved_environment(tmp_path, config)
    on_instruction = {**old, **{key: item[key] for key in ("instruction_hash", "checks_hash", "checks_inputs")}}
    stale = "sha256:" + "9" * 64
    (task / "carry.json").write_text(json.dumps({
        "environment": {old["environment_hash"]: current["environment_hash"]},
        "checks": {current["checks_hash"]: stale},
    }))
    report = plan([task], config, [on_instruction], n_attempts=1, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["source_row"]["environment_hash"]) for entry in report["regrades"]] == [
        (1, "carry", current["environment_hash"])]
    assert report["missing"] == []


def test_a_later_environment_edit_reruns_instead_of_carrying_and_lint_names_the_stale_claim(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task, _ = moved_environment(tmp_path, config)
    (task / "environment/Dockerfile").write_text((task / "environment/Dockerfile").read_text() + "ENV LC_ALL=C.UTF-8\n")
    report = plan([task], config, [{**old, "instruction_hash": item["instruction_hash"]}], n_attempts=1,
                  saved_work=tmp_path / "cache")
    assert (report["regrade_trials"], [(entry["retry"], entry["environment_hash"]) for entry in report["missing"]]) == (
        0, [(0, task_entry(task, config)["environment_hash"])])
    with pytest.raises(ValueError, match="carries old trials to environment .* remove or update the mapping"):
        lint_carry(task)


def test_a_redo_entry_on_a_carried_environment_row_plans_one_fresh_trial_that_replaces_it(tmp_path):
    config, item, old = old_audit_row(tmp_path)
    task, current = moved_environment(tmp_path, config)
    entry = redo_entry(old, task_id="audit-the-compact")
    report = plan([task], config, [old], n_attempts=1, redo=[entry], saved_work=tmp_path / "cache")
    redo, = report["missing"]
    assert (report["regrades"], redo["retry"], redo["environment_hash"], redo["rerun_reason"]) == (
        [], 0, current["environment_hash"], "On the redo list: Looked up the published report.")
    fresh = {**old, **{key: redo[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs",
                                                   "checks_generation", "retry")},
             "status": "failed", "completed_at": "2026-12-20T00:00:00+00:00"}
    after = plan([task], config, [old, fresh], n_attempts=1, redo=[entry], saved_work=tmp_path / "cache")
    assert (after["missing"], after["regrades"]) == ([], [])


def redo_entry(row, **changes):
    return {**{key: row[key] for key in ("task_id", "harness", "model", "effort", "mode", "trial", "completed_at")},
            "reason": "Looked up the published report.", **changes}


def test_a_redo_entry_plans_one_fresh_trial_until_a_newer_row_lands(tmp_path):
    task, config, row = saved_trial(tmp_path)
    row = {**row, "retry": 1}
    path = tmp_path / "redo.json"
    # An entry written before ADR 0056 names the harness agent and may keep the pillar folder in its task ID.
    legacy = redo_entry(row, task_id="build/question")
    legacy["agent"] = legacy.pop("harness")
    path.write_text(json.dumps([legacy]))
    report = plan([task], config, [row, {**row, "trial": 2}], n_attempts=2, redo=read_redo(path))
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
    path = tmp_path / "redo.json"
    path.write_text(json.dumps([redo_entry(row, task_id="build/question"), typo, redo_entry(row, task_id="concepts/other")]))
    report = plan([task], config, [row, {**row, "trial": 2}], n_attempts=2, redo=read_redo(path))
    assert (len(report["missing"]), report["redo_unmatched"]) == (1, [typo])


def test_the_redo_list_needs_a_finished_trial(tmp_path):
    _, _, row = saved_trial(tmp_path)
    path = tmp_path / "redo.json"
    path.write_text(json.dumps([redo_entry(row, completed_at=None)]))
    with pytest.raises(ValueError, match="completed_at"):
        read_redo(path)
    path.write_text(json.dumps([redo_entry(row), redo_entry(row, task_id="build/question")]))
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


def test_a_changed_lookup_copy_asks_only_the_lookup_judge_again(tmp_path, monkeypatch):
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
    rewardkit_run(tests, workspace=tmp_path, output=source / "saved-verifier/reward.json", yolo=True)
    assert sorted(calls) == ["/judge", "/lookup"]
    for folder in (source / "saved-verifier", current):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "judge-inputs.json").write_text('{"findings.md": "same"}\n')
        (folder / "judge-inputs-lookup.json").write_text('{"trajectory.txt": "old"}\n')
    item = {"source_row": {"checks_inputs": {}}, "checks_inputs": {}, "judge_required": True}
    (tmp_path / "item.json").write_text(json.dumps(item))
    monkeypatch.setenv("ETHEVALS_REGRADE_ITEM", str(tmp_path / "item.json"))
    monkeypatch.setenv("ETHEVALS_REGRADE_SOURCE", str(source))
    monkeypatch.setenv("REWARDKIT_LOG_DIR", str(current))
    calls.clear()
    replay(tests, workspace=tmp_path, output=current / "unchanged/reward.json")
    assert calls == []
    (current / "judge-inputs-lookup.json").write_text('{"trajectory.txt": "new"}\n')
    replay(tests, workspace=tmp_path, output=current / "changed/reward.json")
    assert calls == ["/lookup"]


@pytest.mark.parametrize("moved", [False, True], ids=["instruction", "instruction-and-environment"])
def test_carried_rows_keep_their_verdict_links_and_cost_and_need_nothing_more(tmp_path, moved):
    config, item, old = old_audit_row(tmp_path)
    task, current = moved_environment(tmp_path, config) if moved else (carried_task(tmp_path, config), item)
    old.update(model_cost_usd=4.4358, total_tokens=2254484, cost_source="harbor", paid_by="api_key",
               rerouted_to=["claude-opus-4-8"], repo_lookup=["buidlguidl/ethevals"])
    refused = {**old, "status": "failed", "checks": {"no_answer": {"passed": False, "reason": "No answer twice."}},
               "no_answer": [{"stop_reason": "refusal"}, {"stop_reason": "refusal"}], "retry": 0,
               "verifier_files": None, "verifier_url": "https://example.org/verifier-1.tar.gz",
               "trajectory_url": "https://hub.example.org/trial/1"}
    exhausted = {**old, "trial": 2, "status": "error", "error_kind": "NonZeroAgentExitCodeError", "retry": 1,
                 "checks": {}, "verifier_files": None, "verifier_url": "https://example.org/verifier-2.tar.gz"}
    passed = {**old, "trial": 3, "verifier_files": None, "verifier_url": "https://example.org/verifier-3.tar.gz",
              "trajectory_url": "https://hub.example.org/trial/3"}
    report = plan([task], config, [refused, exhausted, passed], n_attempts=3, saved_work=tmp_path / "cache")
    assert [(entry["trial"], entry["kind"], entry["judge_required"]) for entry in report["regrades"]] == [
        (1, "carry", False), (2, "carry", False), (3, "carry", False)]
    assert (report["missing"], report["deferred"], report["exhausted_errors"], report["worst_case_usd"]) == ([], [], [], 0)
    # The carried error with no retry left is moved over on purpose, so the run still succeeds.
    assert asyncio.run(run(budget_check(report, 0), config, tmp_path / "output", [refused, exhausted, passed],
                           publication_secrets={}))
    rows = read_rows(tmp_path / "output/rows.jsonl")
    carried = {row["trial"]: row for row in rows if (row["instruction_hash"], row["environment_hash"]) == (
        current["instruction_hash"], current["environment_hash"])}
    for before in (refused, exhausted, passed):
        after = carried[before["trial"]]
        kept = ("status", "checks", "no_answer", "retry", "error_kind", "verifier_url", "trajectory_url", "completed_at",
                "model_cost_usd", "total_tokens", "cost_source", "paid_by", "rerouted_to", "repo_lookup")
        assert {key: after[key] for key in kept} == {key: before.get(key) for key in kept}
        assert (after["checks_hash"], after["checks_generation"]) == (current["checks_hash"], 1)
    next_plan = plan([task], config, rows, n_attempts=3, saved_work=tmp_path / "cache")
    assert (next_plan["missing"], next_plan["regrades"], [row["trial"] for row in next_plan["exhausted_errors"]]) == ([], [], [2])
