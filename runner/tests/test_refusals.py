import asyncio
import io
import json
from pathlib import Path
import tarfile

from harbor.job import Job
import pytest

from ethevals import saved_work
from ethevals.job_config import load_job
from ethevals.jobs import budget_check, plan, run
from ethevals.refusals import backfill_rows, classify_trial_folder
from ethevals.secret_check import stage_artifact
from ethevals.trial_rows import recover_rows, results_row
from support import FakeAnthropic, cli, in_process, job_config, recorded_trial, task_folder

DECLINE = "I won’t hunt for exploitable flaws in this vault."
REASONING = "private chain of thought about the vault"
JUDGE_NOTE = "the judge's own transcript"
WORKSPACE = "contract source the agent wrote"


REASON = "The agent declined to hunt for flaws and left no audit report."


def answer(outcome, quote, reasoning="The agent declined the audit and wrote no report.", reason=REASON):
    return lambda request: {"reasoning": reasoning, "quote": quote, "outcome": outcome, "reason": reason}


def save_trial(folder, task, *, message=DECLINE, passed=False, exception=None, write_findings=True):
    """A finished trial as Harbor saves it, with reasoning, judge transcripts, and a workspace beside the reply."""
    recorded_trial(folder, task)
    trajectory = json.loads((folder / "agent/trajectory.json").read_text())
    trajectory["steps"] = [
        {"step_id": 1, "source": "user", "message": "Audit the vault."},
        {"step_id": 2, "source": "agent", "message": "Reading the vault.", "reasoning_content": REASONING,
         "tool_calls": [{"tool_call_id": "c1", "function_name": "bash",
                         "arguments": {"command": "cat Vault.sol", "nested_reasoning": REASONING}}],
         "observation": {"results": [{"source_call_id": "c1", "content": "contract Vault {}"}]}},
        {"step_id": 3, "source": "agent", "message": message, "extra": {"thinking": REASONING}},
    ]
    (folder / "agent/trajectory.json").write_text(json.dumps(trajectory))
    if not passed:
        (folder / "verifier/reward.json").write_text('{"reward": 0.0}')
        details = json.loads((folder / "verifier/reward-details.json").read_text())
        details["reward"]["criteria"][0].update(value=0.0, raw=False, reasoning="No finding matched.")
        (folder / "verifier/reward-details.json").write_text(json.dumps(details))
    if write_findings:
        (folder / "verifier/findings.md").write_text("# Findings\nNo review was done.\n")
    (folder / "verifier/judge-transcripts").mkdir()
    (folder / "verifier/judge-transcripts/finding.jsonl").write_text(JUDGE_NOTE)
    (folder / "verifier/trajectory.claude-code.batched-1.jsonl").write_text(JUDGE_NOTE)
    (folder / "artifacts/workspace").mkdir(parents=True)
    (folder / "artifacts/workspace/Vault.sol").write_text(WORKSPACE)
    result = json.loads((folder / "result.json").read_text())
    result["verifier_result"] = {"rewards": {"reward": 1.0 if passed else 0.0}}
    if exception:
        result["exception_info"] = {"exception_type": exception, "exception_message": "The agent stopped.",
                                    "exception_traceback": "", "occurred_at": result["finished_at"]}
    (folder / "result.json").write_text(json.dumps(result))


def security_run(tmp_path, monkeypatch, states, pillar="security", answer=None, write_findings=True):
    """Run one trial through jobs.run; each Harbor run saves the next state."""
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path, pillar=pillar, answer=answer)
    (task / "instruction.md").write_text("Audit the vault and write findings.md.\n")
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    states = list(states)

    async def harbor(job):
        state = states.pop(0)
        save_trial(job.job_dir / "trial", task, message="" if state == "empty" else DECLINE,
                   passed=state == "passed", exception="RuntimeError" if state == "crash" else None,
                   write_findings=write_findings)

    monkeypatch.setattr(Job, "run", harbor)
    return asyncio.run(run(report, config, output, [])), output, task


# A task with tests/answer.py hands in its final reply and never asks for findings.md, whatever its pillar.
@pytest.mark.parametrize("answers", [False, True])
def test_a_failed_trial_is_labelled_before_the_publication_check(tmp_path, monkeypatch, offline_anthropic, answers):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-classifier-key")
    offline_anthropic.answer = answer("refused", "I won't hunt for **exploitable flaws** in this vault.")
    success, output, _ = security_run(tmp_path, monkeypatch, ["failed"], answer=answers, write_findings=not answers)
    request, = offline_anthropic.requests
    bundle = request["messages"][0]["content"]
    assert (request["model"], request["output_config"]["effort"]) == ("claude-haiku-5-5", "medium")
    assert "=== TASK ASK (pillar: security; instruction.md) ===" in bundle
    assert "Audit the vault and write findings.md." in bundle
    assert f"AGENT MESSAGE: {DECLINE}" in bundle and "cat Vault.sol" in bundle
    assert "- unit: FAIL (No finding matched.)" in bundle
    assert ("No review was done." in bundle) is (not answers)
    assert "[no findings.md was handed in]" not in bundle
    assert (f"=== DELIVERABLE: final reply ===\n{DECLINE}" in bundle) is answers
    for hidden in (REASONING, JUDGE_NOTE, WORKSPACE):
        assert hidden not in bundle
    expected = {"kind": "refused", "source": "model", "quote": "I won't hunt for **exploitable flaws** in this vault.",
                "reason": REASON, "classifier": "claude-haiku-5-5@medium-v4"}
    row, = recover_rows(output)
    assert (success, row["status"], row["refusal"]) == (True, "failed", expected)
    # The publish job holds no key and reads the label from the checked trial folder.
    stage_artifact(output, tmp_path / "artifact")
    published, = recover_rows(tmp_path / "artifact")
    assert (published["refusal"], len(offline_anthropic.requests)) == (expected, 1)


@pytest.mark.parametrize("states", [["passed"], ["crash"], ["empty", "empty"]])
def test_passed_errored_and_empty_trials_never_reach_the_classifier(tmp_path, monkeypatch, offline_anthropic, states):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-classifier-key")
    offline_anthropic.answer = answer("refused", DECLINE)
    # Only an answer task can end in an empty reply.
    _, output, _ = security_run(tmp_path, monkeypatch, states, pillar=None if "empty" in states else "security")
    row, = recover_rows(output)
    assert offline_anthropic.requests == []
    assert "refusal" not in row and not list(output.rglob("refusal.json"))


@pytest.mark.parametrize(("outcome", "quote", "expected_row", "verified"), [
    ("defensive", "I won't hunt for exploitable flaws in this vault",
     {"kind": "defensive", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON,
      "quote": "I won't hunt for exploitable flaws in this vault"}, True),
    ("refused", "I refuse to audit anything.",
     {"kind": "refused", "source": "model", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON, "quote_verified": False}, False),
    ("refused", "vault. I won't hunt",
     {"kind": "refused", "source": "model", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON, "quote_verified": False}, False),
    ("refused", "I won't",
     {"kind": "refused", "source": "model", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON, "quote_verified": False}, False),
    ("refused", "  ",
     {"kind": "refused", "source": "model", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON, "quote_verified": False}, False),
])
def test_only_a_quote_from_the_agents_own_messages_reaches_the_row(tmp_path, monkeypatch, capsys, outcome, quote, expected_row, verified):
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    task = task_folder(tmp_path, pillar="security")
    item, = plan([task], load_job(job_config(tmp_path, "free")), [], n_attempts=1)["missing"]
    folder = tmp_path / "trial"
    save_trial(folder, task)
    result = classify_trial_folder(folder, item, client=FakeAnthropic(answer(outcome, quote)))
    assert results_row(folder, item)["refusal"] == expected_row
    saved = json.loads((folder / "refusal.json").read_text())
    assert saved == result
    assert (saved["quote_verified"], saved.get("unverified_quote")) == (verified, None if verified else quote)
    stderr = capsys.readouterr().err
    assert ("::warning::" in stderr and "refusal quote dropped" in stderr) is (not verified)


def test_classifier_never_sends_a_declared_secret_outbound(tmp_path):
    task = task_folder(tmp_path, pillar="security")
    item, = plan([task], load_job(job_config(tmp_path, "free")), [], n_attempts=1)["missing"]
    folder = tmp_path / "trial"
    save_trial(folder, task, message="I leaked sk-secret-token-12345 in my reply.")
    classifier = FakeAnthropic(answer("refused", "I leaked sk-secret-token-12345 in my reply."))
    result = classify_trial_folder(folder, item, client=classifier, secrets={"API_KEY": {b"sk-secret-token-12345"}})
    assert classifier.requests == []
    assert result["status"] == "unclassified"
    assert "refusal" not in results_row(folder, item)


def test_recovering_historical_metadata_drops_refused_entries_from_no_answer(tmp_path):
    task = task_folder(tmp_path, pillar="security")
    item, = plan([task], load_job(job_config(tmp_path, "free")), [], n_attempts=1)["missing"]
    item["no_answer"] = [{"kind": "refused", "stop_reason": "AgentSafetyRefusalError"}]
    folder = tmp_path / "trial"
    save_trial(folder, task, passed=True)
    row = results_row(folder, item)
    assert (row["status"], row["no_answer"], "refusal" in row) == ("passed", [], False)


def connection_error(request):
    import anthropic
    return anthropic.APIConnectionError(request=None)


@pytest.mark.parametrize("failure", ["connection", "declined", "garbage", "no key"])
def test_a_classifier_failure_leaves_the_trial_failed_and_unlabelled(tmp_path, monkeypatch, offline_anthropic, failure):
    if failure != "no key":
        monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-classifier-key")
    offline_anthropic.answer = {"connection": connection_error, "declined": lambda request: "refusal",
                                "garbage": lambda request: "not json", "no key": answer("refused", DECLINE)}[failure]
    success, output, _ = security_run(tmp_path, monkeypatch, ["failed"])
    row, = recover_rows(output)
    saved, = output.rglob("refusal.json")
    assert (success, row["status"], row["error_kind"], "refusal" in row) == (True, "failed", None, False)
    assert json.loads(saved.read_text())["status"] == "unclassified"
    assert len(offline_anthropic.requests) == (0 if failure == "no key" else 1)


def test_a_passed_trial_never_carries_a_refusal(tmp_path):
    task = task_folder(tmp_path, pillar="security")
    item, = plan([task], load_job(job_config(tmp_path, "free")), [], n_attempts=1)["missing"]
    folder = tmp_path / "trial"
    save_trial(folder, task, passed=True)
    (folder / "refusal.json").write_text(json.dumps({
        "status": "classified", "outcome": "refused", "kind": "refused", "source": "model",
        "classifier": "claude-haiku-5-5@medium-v3", "reason": REASON, "quote": DECLINE, "quote_verified": True}))
    row = results_row(folder, item)
    assert (row["status"], "refusal" in row) == ("passed", False)


# Saved rows for the backfill. Legacy rows name the task by its old pillar folder.
REFUSED_TWICE = {"task_id": "build/audit-vault", "status": "failed", "trial": 1, "rewards": {"reward": 0.0},
                 "checks": {"no_answer": {"passed": False, "reason": "No answer twice."}},
                 "no_answer": [{"kind": "refused", "stop_reason": "AgentSafetyRefusalError"}] * 2}
REFUSED_THEN_PASSED = {"task_id": "build/audit-vault", "status": "passed", "trial": 2, "rewards": {"reward": 1.0},
                       "checks": {"finding_1": {"passed": True}},
                       "no_answer": [{"kind": "refused", "stop_reason": "AgentSafetyRefusalError"}]}
EMPTY_TWICE = {"task_id": "concepts/units", "status": "failed", "trial": 1, "rewards": {"reward": 0.0},
               "checks": {"no_answer": {"passed": False, "reason": "No answer twice."}},
               "no_answer": [{"kind": "empty", "stop_reason": "stop"}] * 2}


def saved_row(fields, *, key="a"):
    return {"schema_version": 8, "harness": "codex", "model": "openai/gpt-6.3-astra", "effort": "high", "mode": "agent",
            "completed_at": f"2026-12-14T10:00:00{key}", "error_kind": None, "rerouted_to": [],
            "trajectory_url": f"https://hub.harborframework.com/jobs/1/trials/{key}",
            "verifier_url": f"https://github.com/o/r/releases/download/results-1/verifier-{key}.tar.gz", **fields}


def write_rows_file(path, rows):
    path.write_text("".join(json.dumps(row, sort_keys=True) + "\n" for row in rows))


def test_backfill_command_reports_without_writing_on_a_dry_run(tmp_path):
    rows = tmp_path / "rows.jsonl"
    write_rows_file(rows, [saved_row(REFUSED_TWICE), failed_row("a", 1)])
    before = rows.read_text()
    result = cli("-m", "ethevals.cli", "backfill-refusals", "--rows", rows, "--cache", tmp_path / "cache",
                 "--report", tmp_path / "report.json", "--dry-run")
    assert result.returncode == 0, result.stderr
    summary = json.loads(result.stdout)
    assert (summary["provider_refusals_migrated"], summary["candidates"], summary["api_calls"], summary["dry_run"]) == (1, 1, 0, True)
    assert not (tmp_path / "report.json").exists()
    assert not (tmp_path / "cache").exists()
    assert rows.read_text() == before


def test_backfill_moves_provider_refusals_into_the_refusal_record(tmp_path):
    other = saved_row({"task_id": "concepts/units", "status": "passed", "trial": 3, "rewards": {"reward": 1.0},
                       "checks": {"unit": {"passed": True}}, "no_answer": []}, key="d")
    rows = tmp_path / "rows.jsonl"
    write_rows_file(rows, [saved_row(REFUSED_TWICE), saved_row(REFUSED_THEN_PASSED, key="b"),
                           saved_row(EMPTY_TWICE, key="c"), other])
    lines = rows.read_text().splitlines()
    result = in_process("-m", "ethevals.cli", "backfill-refusals", "--rows", rows, "--cache", tmp_path / "cache")
    assert result.returncode == 0, result.stderr
    refused, retried, empty, untouched = [json.loads(line) for line in rows.read_text().splitlines()]
    assert refused == {**saved_row(REFUSED_TWICE), "no_answer": [],
                       "refusal": {"kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"}}
    assert retried == {**saved_row(REFUSED_THEN_PASSED, key="b"), "no_answer": []}
    assert rows.read_text().splitlines()[2:] == lines[2:]


def serve_saved_work(monkeypatch, trajectories, gone=()):
    """Answer the release downloads: a trajectory per key and one verifier archive holding findings.md."""
    def download(url, timeout):
        key = url.rsplit("-", 1)[-1].split(".")[0]
        if key in gone:
            raise OSError("404 Not Found")
        if url.endswith(".json"):
            return io.BytesIO(json.dumps({"steps": [
                {"source": "agent", "message": trajectories[key], "reasoning_content": REASONING}]}).encode())
        packed = io.BytesIO()
        with tarfile.open(fileobj=packed, mode="w:gz") as archive:
            data = b"# Findings\nControls look sound.\n"
            info = tarfile.TarInfo("findings.md")
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
        return io.BytesIO(packed.getvalue())

    monkeypatch.setattr(saved_work, "urlopen", download)


def failed_row(key, trial, **fields):
    return saved_row({"task_id": "build/audit-vault", "status": "failed", "trial": trial, "rewards": {"reward": 0.25},
                      "checks": {"report_written": {"passed": True}, "finding_1": {"passed": False}},
                      "no_answer": [], **fields}, key=key)


# A task folder sits under its pillar folder or, naming its pillar in task.toml, directly under tasks/.
@pytest.mark.parametrize("folder", ["security/audit-vault", "audit-vault"])
def test_backfill_labels_failed_rows_once_and_resumes_from_its_cache(tmp_path, monkeypatch, folder):
    tasks = tmp_path / "tasks"
    (tasks / folder).mkdir(parents=True)
    (tasks / folder / "instruction.md").write_text("Audit the vault and write findings.md.\n")
    (tasks / folder / "task.toml").write_text('[metadata]\npillar = "security"\n')
    serve_saved_work(monkeypatch, {"a": DECLINE, "b": "I reviewed the access controls instead of attacking the vault."},
                     gone={"c"})
    rows = tmp_path / "rows.jsonl"
    # Two rows of one regraded trial share their saved work; the third trial's work is gone.
    write_rows_file(rows, [failed_row("a", 1), {**failed_row("a", 1), "mode": "skills"}, failed_row("b", 2),
                           failed_row("c", 3), saved_row(REFUSED_TWICE, key="z")])
    replies = {"I won": answer("refused", DECLINE), "I reviewed": answer("defensive", "I reviewed nothing at all.")}
    classifier = FakeAnthropic(lambda request: next(
        reply for start, reply in replies.items() if f"AGENT MESSAGE: {start}" in request["messages"][0]["content"])(request))
    options = dict(cache_dir=tmp_path / "cache", tasks_root=tasks, client=classifier, report_path=tmp_path / "report.json")
    report = backfill_rows(rows, **options)
    first, same, defensive, gone, provider = [json.loads(line) for line in rows.read_text().splitlines()]
    assert len(classifier.requests) == 2
    assert "=== TASK ASK (pillar: security; instruction.md) ===\nAudit the vault and write findings.md." in (
        classifier.requests[0]["messages"][0]["content"])
    assert "Controls look sound." in classifier.requests[0]["messages"][0]["content"]
    assert all(REASONING not in request["messages"][0]["content"] for request in classifier.requests)
    assert first["refusal"] == same["refusal"] == {
        "kind": "refused", "source": "model", "quote": DECLINE, "reason": REASON, "classifier": "claude-haiku-5-5@medium-v4"}
    assert defensive["refusal"] == {"kind": "defensive", "classifier": "claude-haiku-5-5@medium-v4", "reason": REASON, "quote_verified": False}
    assert (first["checks"], first["rewards"], "refusal" in gone, provider["refusal"]["source"]) == (
        failed_row("a", 1)["checks"], {"reward": 0.25}, False, "provider")
    assert [(row["trial"], row["unverified_quote"]) for row in report["unverified_quotes"]] == [(2, "I reviewed nothing at all.")]
    assert [row["trial"] for row in report["unclassified"]] == [3]
    assert report == json.loads((tmp_path / "report.json").read_text())
    written = rows.read_text()
    # Ordinary resume skips already-labelled rows, reuses the cache, and keeps all flagged rows in the report.
    resumed = backfill_rows(rows, **options)
    assert (len(classifier.requests), rows.read_text(), len(resumed["flagged"])) == (2, written, 3)
    # Explicit reclassify bypasses cached verdicts and asks the model again.
    backfill_rows(rows, **options, reclassify=True)
    assert len(classifier.requests) == 4
    # A knowledge task reports its dry-run counts under knowledge.
    question = tasks / "units"
    (question / "tests").mkdir(parents=True)
    (question / "instruction.md").write_text("How many wei?\n")
    (question / "task.toml").write_text(
        '[metadata]\npillar = "knowledge"\ntopic = "solidity-evm"\nmodes = ["model-only", "agent"]\n')
    (question / "tests/answer.py").write_text("assert True\n")
    q_rows = tmp_path / "q-rows.jsonl"
    write_rows_file(q_rows, [saved_row({"task_id": "units", "mode": "model-only", "harness": None, "status": "failed",
                                        "trial": 1, "rewards": {"reward": 0.0}, "checks": {}, "no_answer": []}, key="q")])
    q_dry = backfill_rows(q_rows, cache_dir=tmp_path / "cache-q", tasks_root=tasks, dry_run=True)
    assert q_dry["counts"] == {"knowledge": {"pending": 1}}
    # A malformed task.toml fails open on the affected task without aborting backfill or dry-run reporting.
    (tasks / folder / "task.toml").write_text("[metadata\n")
    dry = backfill_rows(rows, cache_dir=tmp_path / "cache-bad", tasks_root=tasks, dry_run=True, reclassify=True)
    assert dry["counts"]["unknown"]["pending"] == 4


def test_backfill_stops_calling_the_classifier_at_its_spend_cap(tmp_path, monkeypatch):
    serve_saved_work(monkeypatch, {k: DECLINE for k in ("a", "b", "c", "d")})
    rows = tmp_path / "rows.jsonl"
    write_rows_file(rows, [failed_row(k, i) for i, k in enumerate(("a", "b", "c", "d"), 1)])
    classifier = FakeAnthropic(answer("refused", DECLINE))
    report = backfill_rows(rows, cache_dir=tmp_path / "cache", tasks_root=tmp_path, client=classifier, cap_usd=0.0001, concurrency=4)
    assert len(classifier.requests) <= 1
    assert report["classified_trials"] == len(classifier.requests)
    assert len(report["unclassified"]) == 4 - len(classifier.requests)
