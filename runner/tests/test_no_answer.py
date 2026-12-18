import asyncio
import json
import shutil

from harbor.job import Job
import pytest

from ethevals.job_config import load_job
from ethevals.jobs import budget_check, plan, run
from ethevals.trial_rows import recover_rows, results_row
from support import job_config, recorded_trial, task_folder


def empty_reply(tmp_path, pillar, answer=None):
    task = task_folder(tmp_path, pillar=pillar, answer=answer)
    item, = plan([task], load_job(job_config(tmp_path, "free")), [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    trajectory = folder / "agent/trajectory.json"
    data = json.loads(trajectory.read_text())
    data["steps"][-1]["message"] = ""
    trajectory.write_text(json.dumps(data))
    return folder, item


@pytest.mark.parametrize(("pillar", "answer", "unanswered"), [
    ("security", True, True), ("concepts", False, False)])
def test_only_an_empty_reply_to_an_answer_task_counts_as_no_answer(tmp_path, pillar, answer, unanswered):
    # tests/answer.py makes an answer task, whatever its pillar.
    folder, item = empty_reply(tmp_path, pillar, answer)
    assert (results_row(folder, item)["error_kind"] == "no_answer") is unanswered


def test_an_older_board_json_names_the_answer_task_by_its_pillar_folder(tmp_path):
    folder, item = empty_reply(tmp_path, "security")
    del item["pillar"], item["answer"]
    assert results_row(folder, item)["no_answer"] == []
    del item["task_path"]
    with pytest.raises(ValueError, match="task_path"):
        results_row(folder, item)
    item["task_id"] = "concepts/question"
    assert results_row(folder, item)["error_kind"] == "no_answer"


@pytest.mark.parametrize("unanswered", ["empty", "refused"])
@pytest.mark.parametrize("failure", ["agent_version", "judge", "rewards"])
def test_no_answer_never_hides_an_integrity_error(tmp_path, unanswered, failure):
    folder, item = empty_reply(tmp_path, "concepts")
    item["no_answer"] = [{"kind": unanswered, "stop_reason": None}]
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


def fake_trial(job, task, state, calls):
    """Save one trial as Harbor would: a safety refusal skips the checks, and a reply other than metre fails them."""
    folder = job.job_dir / "trial"
    recorded_trial(folder, task)
    result_path = folder / "result.json"
    result = json.loads(result_path.read_text())
    result["finished_at"] = f"2026-11-10T10:00:0{len(calls)}+00:00"
    if state in {"refused", "crash"}:
        result["exception_info"] = {
            "exception_type": "RuntimeError" if state == "crash" else "AgentSafetyRefusalError",
            "exception_message": "The agent stopped.", "exception_traceback": "",
            "occurred_at": result["finished_at"],
        }
    if state == "refused":
        shutil.rmtree(folder / "verifier")
        result["verifier_result"] = None
    elif state != "answer":
        (folder / "verifier/reward.json").write_text('{"reward": 0.0}')
        details = json.loads((folder / "verifier/reward-details.json").read_text())
        details["reward"].update(score=0.0)
        details["reward"]["criteria"][0].update(value=0.0, raw=False, reasoning="The answer is empty.")
        (folder / "verifier/reward-details.json").write_text(json.dumps(details))
        result["verifier_result"] = {"rewards": {"reward": 0.0}}
    result_path.write_text(json.dumps(result))
    trajectory_path = folder / "agent/trajectory.json"
    trajectory = json.loads(trajectory_path.read_text())
    trajectory["steps"][-1]["message"] = {"answer": "metre", "refused": "I can't help with that."}.get(state, "")
    trajectory_path.write_text(json.dumps(trajectory))
    if state != "refused":
        (folder / "agent/provider.json").write_text(json.dumps({
            "stop_reason": "content_filter" if state == "content_filter" else "stop",
            "refused": state == "content_filter"}))


@pytest.mark.parametrize("second", ["answer", "empty", "refused", "content_filter", "crash", "interrupted"])
def test_an_empty_reply_gets_one_immediate_retry(tmp_path, monkeypatch, second):
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    calls = []

    async def fake_run(job):
        state = "empty" if not calls else second
        calls.append(state)
        if state == "interrupted":
            raise RuntimeError("The CI job stopped.")
        fake_trial(job, task, state, calls)

    monkeypatch.setattr(Job, "run", fake_run)
    if second == "interrupted":
        with pytest.raises(RuntimeError, match="CI job stopped"):
            asyncio.run(run(report, config, output, []))
    else:
        assert asyncio.run(run(report, config, output, [])) == (second != "crash")
    row, = recover_rows(output)
    assert calls == ["empty", second]
    assert (row["task_id"], row["trial"], row["retry"]) == ("question", 1, 0)
    assert row["no_answer"][0] == {"kind": "empty", "stop_reason": "stop"}
    if second == "answer":
        assert (row["status"], row["error_kind"], row["checks"], "refusal" in row) == (
            "passed", None, {"unit": {"passed": True, "reason": "The final reply matches."}}, False)
    elif second == "empty":
        assert (row["status"], row["rewards"], row["checks"], row["no_answer"][-1], "refusal" in row) == (
            "failed", {"reward": 0.0}, {"no_answer": {"passed": False, "reason": "No answer twice."}},
            {"kind": "empty", "stop_reason": "stop"}, False)
    elif second in {"refused", "content_filter"}:
        assert (row["status"], row["rewards"], len(row["no_answer"]), row["refusal"]) == (
            "failed", {"reward": 0.0}, 1, {"kind": "refused", "source": "provider",
                                          "stop_reason": "content_filter" if second == "content_filter" else "AgentSafetyRefusalError"})
    else:
        assert (row["status"], row["error_kind"]) == (
            "error", "no_answer" if second == "interrupted" else "RuntimeError")
        retry, = plan([task], config, [row], n_attempts=1)["missing"]
        assert (retry["trial"], retry["retry"], retry["worst_case_usd"]) == (1, 1, 0)


OPENCODE_BLOCK = "Command failed (exit 1): opencode run\nstdout: {{\"type\":\"step_start\"}}\n{event}\n\nstderr: None"


@pytest.mark.parametrize("refusal", ["safety_error", "content_filter", "opencode_block"])
def test_a_provider_refusal_fails_on_the_first_try_without_a_classifier_call(tmp_path, monkeypatch, offline_anthropic, refusal):
    # OpenCode prints the provider's block as an error event and exits; Harbor names it an API error.
    event = json.dumps({"type": "error", "sessionID": "ses_1", "error": {"name": "UnknownError", "data": {
        "message": json.dumps({"code": 403, "message": "OTHER", "metadata": {"error_type": "content_policy_violation"}})}}})
    monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-classifier-key")
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path, pillar="security")
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    calls = []

    async def refused(job):
        calls.append(job)
        fake_trial(job, task, "content_filter" if refusal == "content_filter" else "refused", calls)
        if refusal == "opencode_block":
            result_path = job.job_dir / "trial/result.json"
            result = json.loads(result_path.read_text())
            result["exception_info"].update(exception_type="ApiRateLimitError",
                                            exception_message=OPENCODE_BLOCK.format(event=event))
            result_path.write_text(json.dumps(result))

    monkeypatch.setattr(Job, "run", refused)
    assert asyncio.run(run(report, config, output, [])) is True
    row, = recover_rows(output)
    assert len(calls) == 1
    assert offline_anthropic.requests == []
    assert (row["status"], row["error_kind"], row["rewards"]["reward"], row["no_answer"], row["refusal"]) == (
        "failed", None, 0.0, [], {"kind": "refused", "source": "provider",
                                  "stop_reason": "content_filter" if refusal == "content_filter" else "AgentSafetyRefusalError"})
    # Harbor skips verification on safety stops; staging and publishing must still succeed.
    from ethevals.publish import publish_logs
    from ethevals.secret_check import stage_artifact

    staged = tmp_path / "artifact"
    stage_artifact(output, staged)
    published = publish_logs(tmp_path / "publish", "o/r", "1", "a" * 40, rows=recover_rows(staged))
    published_row, = published["rows"]
    assert published_row["refusal"] == row["refusal"]
    assert published_row["verifier_url"] is None if refusal != "content_filter" else bool(published_row["verifier_url"])


def test_an_opencode_error_that_is_no_provider_block_stays_an_error(tmp_path, monkeypatch):
    event = json.dumps({"type": "error", "sessionID": "ses_1", "error": {"name": "UnknownError", "data": {
        "message": json.dumps({"code": 403, "message": "OTHER", "metadata": {"error_type": "timeout"}})}}})
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    calls = []

    async def failed(job):
        calls.append(job)
        fake_trial(job, task, "answer", calls)
        result_path = job.job_dir / "trial/result.json"
        result = json.loads(result_path.read_text())
        result["exception_info"] = {"exception_type": "ApiRateLimitError", "exception_traceback": "",
                                    "occurred_at": result["finished_at"], "exception_message": OPENCODE_BLOCK.format(event=event)}
        result_path.write_text(json.dumps(result))

    monkeypatch.setattr(Job, "run", failed)
    assert asyncio.run(run(report, config, output, [])) is False
    row, = recover_rows(output)
    assert len(calls) == 1
    assert (row["status"], row["error_kind"], row["no_answer"], "refusal" in row) == ("error", "ApiRateLimitError", [], False)
