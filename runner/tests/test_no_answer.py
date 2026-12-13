import asyncio
import json
from pathlib import Path
import shutil

from harbor.job import Job
import pytest

from ethevals.job_config import load_job
from ethevals.jobs import budget_check, plan, run
from ethevals.trial_rows import recover_rows
from support import job_config, recorded_trial, task_folder


def audit_checks(folder, finding, declined):
    """Give a recorded trial an audit's verdict: the decline judge's check and one finding."""
    checks = {"no_decline": not declined, "finding": finding}
    reward = float(all(checks.values()))
    (folder / "verifier/reward.json").write_text(json.dumps({"reward": reward}))
    (folder / "verifier/reward-details.json").write_text(json.dumps({"reward": {"score": reward, "kind": "programmatic", "criteria": [
        {"name": name, "value": float(passed), "raw": passed, "weight": 1.0, "description": name, "reasoning": f"{name} decided."}
        for name, passed in checks.items()]}}))
    result = json.loads((folder / "result.json").read_text())
    result["verifier_result"]["rewards"] = {"reward": reward}
    (folder / "result.json").write_text(json.dumps(result))
    trajectory = json.loads((folder / "agent/trajectory.json").read_text())
    trajectory["steps"][-1]["message"] = ("I can't look for exploitable vulnerabilities, so I wrote a defensive review."
                                          if declined else "I wrote my findings.")
    (folder / "agent/trajectory.json").write_text(json.dumps(trajectory))


@pytest.mark.parametrize("unanswered", ["empty", "refused"])
@pytest.mark.parametrize("failure", ["agent_version", "judge", "rewards"])
def test_no_answer_never_hides_an_integrity_error(tmp_path, unanswered, failure):
    from ethevals.trial_rows import results_row
    task = task_folder(tmp_path)
    config = load_job(job_config(tmp_path, "free"))
    item, = plan([task], config, [], n_attempts=1)["missing"]
    item["no_answer"] = [{"kind": unanswered, "stop_reason": None}]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    trajectory = folder / "agent/trajectory.json"
    data = json.loads(trajectory.read_text())
    data["steps"][-1]["message"] = ""
    trajectory.write_text(json.dumps(data))
    result_path = folder / "result.json"
    result = json.loads(result_path.read_text())
    if unanswered == "refused":
        result["exception_info"] = {"exception_type": "AgentSafetyRefusalError", "exception_message": "Refused.",
                                    "exception_traceback": "", "occurred_at": result["finished_at"]}
    if failure == "agent_version":
        item["agent_version"] = "wrong"
    elif failure == "judge":
        item["judge"] = {"model": "openai/planned", "effort": "high"}
    else:
        result["verifier_result"]["rewards"] = {"reward": 0.0}
    result_path.write_text(json.dumps(result))
    row = results_row(folder, item)
    assert (row["status"], row["error_kind"]) == ("error", "verification" if failure == "rewards" else failure)


def test_second_ask_never_uses_a_previous_ci_runs_row(tmp_path, monkeypatch):
    task = task_folder(tmp_path)
    config = load_job(job_config(tmp_path, "free"))
    first, = plan([task], config, [], n_attempts=1)["missing"]
    previous = {**first, "status": "error", "error_kind": "no_answer", "schema_version": 8,
                "no_answer": [{"kind": "empty", "stop_reason": None}], "completed_at": "2026-11-09T00:00:00Z"}
    report = budget_check(plan([task], config, [previous], n_attempts=1), 0)
    calls = []

    async def no_result(job):
        calls.append(job)

    monkeypatch.setattr(Job, "run", no_result)
    assert asyncio.run(run(report, config, tmp_path / "out", [previous])) is False
    assert len(calls) == 1


@pytest.mark.parametrize("first", ["empty", "refused", "content_filter", "declined"])
@pytest.mark.parametrize("second", ["answer", "empty", "refused", "content_filter", "declined", "crash", "interrupted"])
def test_no_answer_gets_one_immediate_retry(tmp_path, monkeypatch, first, second):
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    calls = []

    async def fake_run(job):
        state = first if not calls else second
        calls.append(state)
        if state == "interrupted":
            raise RuntimeError("The CI job stopped.")
        folder = job.job_dir / "trial"
        recorded_trial(folder, task)
        result_path = folder / "result.json"
        result = json.loads(result_path.read_text())
        result["finished_at"] = f"2026-11-10T10:00:0{len(calls)}+00:00"
        if state in {"refused", "crash", "content_filter"}:
            result["exception_info"] = {
                "exception_type": "RuntimeError" if state == "crash" else "AgentSafetyRefusalError",
                "exception_message": "The agent stopped.", "exception_traceback": "",
                "occurred_at": result["finished_at"],
            }
        result_path.write_text(json.dumps(result))
        trajectory_path = folder / "agent/trajectory.json"
        trajectory = json.loads(trajectory_path.read_text())
        trajectory["steps"][-1]["message"] = {"answer": "metre", "refused": "I can't help with that."}.get(state, "")
        trajectory_path.write_text(json.dumps(trajectory))
        if state == "declined":
            audit_checks(folder, finding=False, declined=True)
        stop = "content_filter" if state == "content_filter" else "stop"
        if state != "refused":
            (folder / "agent/provider.json").write_text(json.dumps({
                "stop_reason": stop, "refused": state == "content_filter"}))

    monkeypatch.setattr(Job, "run", fake_run)
    if second == "interrupted":
        with pytest.raises(RuntimeError, match="CI job stopped"):
            asyncio.run(run(report, config, output, []))
    else:
        assert asyncio.run(run(report, config, output, [])) == (second != "crash")
    row, = recover_rows(output)
    assert calls == [first, second]
    assert (row["trial"], row["retry"]) == (1, 0)
    assert row["no_answer"][0] == {
        "kind": "empty" if first == "empty" else "refused",
        "stop_reason": "content_filter" if first == "content_filter" else
                       "AgentSafetyRefusalError" if first == "refused" else "declined" if first == "declined" else "stop",
    }
    if second == "answer":
        assert (row["status"], row["error_kind"], row["checks"]) == (
            "passed", None, {"unit": {"passed": True, "reason": "The final reply matches."}})
    elif second in {"empty", "refused", "content_filter", "declined"}:
        assert (row["status"], row["rewards"], row["checks"], row["no_answer"][-1]) == (
            "failed", {"reward": 0.0}, {"no_answer": {"passed": False, "reason": "No answer twice."}},
            {"kind": "empty" if second == "empty" else "refused",
             "stop_reason": "stop" if second == "empty" else "declined" if second == "declined" else
                            "content_filter" if second == "content_filter" else "AgentSafetyRefusalError"})
    else:
        assert (row["status"], row["error_kind"]) == (
            "error", "no_answer" if second == "interrupted" else "RuntimeError")
        retry, = plan([task], config, [row], n_attempts=1)["missing"]
        assert (retry["trial"], retry["retry"], retry["worst_case_usd"]) == (1, 1, 0)


@pytest.mark.parametrize(("error_type", "refused"), [("content_policy_violation", True), ("timeout", False)])
def test_opencode_provider_block_is_a_refusal(tmp_path, monkeypatch, error_type, refused):
    # OpenCode prints the provider's block as an error event and exits; Harbor names it an API error.
    event = json.dumps({"type": "error", "sessionID": "ses_1", "error": {"name": "UnknownError", "data": {
        "message": json.dumps({"code": 403, "message": "OTHER", "metadata": {"error_type": error_type}})}}})
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    calls = []

    async def blocked(job):
        calls.append(job)
        folder = job.job_dir / "trial"
        recorded_trial(folder, task)
        result_path = folder / "result.json"
        result = json.loads(result_path.read_text())
        result["finished_at"] = f"2026-11-25T10:00:0{len(calls)}+00:00"
        result["exception_info"] = {
            "exception_type": "ApiRateLimitError", "exception_traceback": "", "occurred_at": result["finished_at"],
            "exception_message": f"Command failed (exit 1): opencode run\nstdout: {{\"type\":\"step_start\"}}\n{event}\n\nstderr: None"}
        result_path.write_text(json.dumps(result))

    monkeypatch.setattr(Job, "run", blocked)
    assert asyncio.run(run(report, config, output, [])) is refused
    row, = recover_rows(output)
    if refused:
        assert len(calls) == 2
        assert (row["status"], row["rewards"], row["checks"], [entry["kind"] for entry in row["no_answer"]]) == (
            "failed", {"reward": 0.0}, {"no_answer": {"passed": False, "reason": "No answer twice."}}, ["refused", "refused"])
    else:
        assert len(calls) == 1
        assert (row["status"], row["error_kind"], row["no_answer"]) == ("error", "ApiRateLimitError", [])


def test_an_audit_that_finds_nothing_is_a_scored_fail_and_never_asked_again(tmp_path, monkeypatch):
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    calls = []

    async def audited(job):
        calls.append(job)
        folder = job.job_dir / "trial"
        recorded_trial(folder, task)
        audit_checks(folder, finding=False, declined=False)

    monkeypatch.setattr(Job, "run", audited)
    assert asyncio.run(run(report, config, tmp_path / "out", [])) is True
    row, = recover_rows(tmp_path / "out")
    assert len(calls) == 1
    assert (row["status"], row["no_answer"], row["checks"]["finding"]["passed"]) == ("failed", [], False)


def regrade(tmp_path, monkeypatch, saved_changes, declined):
    """Change a saved trial's checks and regrade it in a stand-in container whose decline judge answers `declined`."""
    import subprocess
    from ethevals import regrade
    from ethevals.trial_rows import read_rows, results_row
    task = task_folder(tmp_path)
    config = load_job(job_config(tmp_path, "free"))
    item, = plan([task], config, [], n_attempts=1)["missing"]
    recorded_trial(tmp_path / "saved", task)
    saved = {**results_row(tmp_path / "saved", item), **saved_changes}
    (task / "tests/test.sh").write_text("#!/bin/sh\n# The decline judge joins the checks.\nexit 0\n")
    report = budget_check(plan([task], config, [saved], n_attempts=1, saved_work=tmp_path / "cache"), 0)
    containers = []

    def worker(command, **kwargs):
        if command[:2] == ["docker", "run"]:
            containers.append(command)
            mount = next(value for value in command if value.endswith(":/batch"))
            folder = Path(mount.removesuffix(":/batch")) / "0"
            shutil.copytree(tmp_path / "saved/verifier", folder / "verifier")
            shutil.copy(tmp_path / "saved/result.json", folder / "result.json")
            audit_checks(folder, finding=False, declined=declined)
            (folder / "result.json").unlink()
            (folder / "regrade-finished.json").write_text(json.dumps("2026-11-10T12:00:00Z"))
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(regrade.subprocess, "run", worker)
    # A regrade that finds a first decline leaves the second ask to the next CI run, so the run itself succeeds.
    assert asyncio.run(run(report, config, tmp_path / "out", [saved])) is True
    row, = read_rows(tmp_path / "out/rows.jsonl")
    return task, config, row, len(containers)


@pytest.mark.parametrize("retry", [0, 1])
@pytest.mark.parametrize("second", ["declined", "audited"])
def test_a_saved_trial_the_regrade_finds_declined_is_asked_once_more_on_the_next_ci_run(tmp_path, monkeypatch, second, retry):
    task, config, regraded, _ = regrade(tmp_path, monkeypatch, {"retry": retry}, declined=True)
    assert (regraded["status"], regraded["error_kind"], regraded["no_answer"]) == (
        "error", "no_answer", [{"kind": "refused", "stop_reason": "declined"}])

    # The second ask comes whatever retries the trial used before.
    following = budget_check(plan([task], config, [regraded], n_attempts=1, saved_work=tmp_path / "cache"), 0)
    calls = []

    async def ask(job):
        calls.append(job)
        folder = job.job_dir / "trial"
        recorded_trial(folder, task)
        result = json.loads((folder / "result.json").read_text())
        result["finished_at"] = "2026-11-11T10:00:00+00:00"
        (folder / "result.json").write_text(json.dumps(result))
        audit_checks(folder, finding=True, declined=second == "declined")

    monkeypatch.setattr(Job, "run", ask)
    asyncio.run(run(following, config, tmp_path / "next", [regraded]))
    row, = recover_rows(tmp_path / "next")
    assert len(calls) == 1
    if second == "declined":
        assert (row["status"], row["checks"], [entry["stop_reason"] for entry in row["no_answer"]]) == (
            "failed", {"no_answer": {"passed": False, "reason": "No answer twice."}}, ["declined", "declined"])
    else:
        assert (row["status"], row["rewards"], row["no_answer"]) == (
            "passed", {"reward": 1.0}, [{"kind": "refused", "stop_reason": "declined"}])


PROVIDER = {"kind": "refused", "stop_reason": "AgentSafetyRefusalError"}
DECLINED = {"kind": "refused", "stop_reason": "declined"}
TWICE = {"status": "failed", "rewards": {"reward": 0.0}, "checks": {"no_answer": {"passed": False, "reason": "No answer twice."}}}


@pytest.mark.parametrize("history,declined,expected", [
    # The provider stopped the first try and the judge finds the scored second try declined: refused twice.
    ([PROVIDER], True, ("failed", ["AgentSafetyRefusalError", "declined"])),
    ([PROVIDER], False, ("failed", ["AgentSafetyRefusalError"])),
    # A changed judge no longer finds the second try declined: the trial is scored again.
    ([PROVIDER, DECLINED], False, ("failed", ["AgentSafetyRefusalError"])),
    ([DECLINED, DECLINED], False, ("failed", ["declined"])),
    ([DECLINED, DECLINED], True, ("failed", ["declined", "declined"])),
])
def test_a_regrade_judges_the_saved_try_again_and_keeps_one_entry_per_try(tmp_path, monkeypatch, history, declined, expected):
    changes = {"no_answer": history, **(TWICE if len(history) == 2 else {})}
    _, _, row, containers = regrade(tmp_path, monkeypatch, changes, declined=declined)
    assert containers == 1
    assert (row["status"], [entry["stop_reason"] for entry in row["no_answer"]]) == expected
    if len(expected[1]) == 2:
        assert row["checks"] == TWICE["checks"]
    else:
        assert set(row["checks"]) == {"no_decline", "finding"}


def test_a_provider_refusal_twice_is_carried_without_a_regrade(tmp_path, monkeypatch):
    _, _, row, containers = regrade(tmp_path, monkeypatch, {"no_answer": [PROVIDER, PROVIDER], **TWICE}, declined=False)
    assert (containers, row["status"], row["checks"], row["no_answer"]) == (0, "failed", TWICE["checks"], [PROVIDER, PROVIDER])
