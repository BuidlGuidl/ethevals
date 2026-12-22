import asyncio
import json
from pathlib import Path
import shutil

import litellm
import pytest

from ethevals.checks import read_reward
from ethevals.job_config import load_job
from ethevals.jobs import budget_check, plan, run
from ethevals.trial_rows import results_row, fold_rows
from support import ROOT, add_judge, ci_script, job_config, recorded_trial, task_folder


def saved_trial(tmp_path):
    task = task_folder(tmp_path)
    config = load_job(job_config(tmp_path, "free"))
    item, = plan([task], config, [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    row = results_row(folder, item)
    return task, config, row


def saved_regrade(tmp_path):
    task, config, row = saved_trial(tmp_path)
    (task / "tests/test.sh").write_text("Changed checks.\n")
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    item, = report["regrades"]
    output = tmp_path / "output"
    job = output / "jobs/regrade"
    folder = job / "0"
    shutil.copytree(tmp_path / "saved", folder)
    (job / "board.json").write_text(json.dumps(item))
    (job / "regrade.json").write_text(json.dumps([item]))
    (folder / "regrade-finished.json").write_text(json.dumps("2026-11-10T12:00:00Z"))
    return task, config, row, report, output, folder


@pytest.mark.parametrize("failure", ["worker", "reward", "secret"])
def test_failed_regrade_preserves_the_saved_row_and_plans_again(tmp_path, failure):
    from ethevals.trial_rows import recover_rows
    from ethevals.secret_check import check_output

    task, config, old, report, output, folder = saved_regrade(tmp_path)
    if failure == "worker":
        (folder / "regrade-error.json").write_text(json.dumps({"error_kind": "verification", "error_reason": "Worker failed."}))
    elif failure == "reward":
        (folder / "verifier/reward.json").write_text("broken")
    else:
        (folder / "agent/key.txt").write_text("private-credential-value")
    check_output(output, {"KEY": {b"private-credential-value"}})
    recovered = fold_rows([old], recover_rows(output))
    assert recovered == [old]
    from ethevals.secret_check import stage_artifact
    stage_artifact(output, tmp_path / "artifact")
    assert fold_rows([old], recover_rows(tmp_path / "artifact")) == [old]
    again = plan([task], config, recovered, n_attempts=1, saved_work=tmp_path / "cache")
    assert (again["missing_trials"], again["regrade_trials"], again["regrades"][0]["checks_hash"]) == (
        0, 1, report["regrades"][0]["checks_hash"])


@pytest.mark.parametrize("failure", ["missing", "model", "effort"])
def test_regrade_rejects_an_unrecorded_or_different_planned_judge(tmp_path, failure):
    from ethevals.trial_rows import recover_rows

    _, _, old, _, output, folder = saved_regrade(tmp_path)
    metadata = output / "jobs/regrade/regrade.json"
    items = json.loads(metadata.read_text())
    items[0]["judge"] = {"model": "openai/planned", "effort": "high"}
    metadata.write_text(json.dumps(items))
    if failure != "missing":
        details = json.loads((folder / "verifier/reward-details.json").read_text())
        detail = next(iter(details.values()))
        detail.update(kind="llm", judge={"model": "openai/other" if failure == "model" else "openai/planned",
                                        "reasoning_effort": "low" if failure == "effort" else "high"})
        for criterion in detail["criteria"]:
            criterion["raw"] = "yes"
        (folder / "verifier/reward-details.json").write_text(json.dumps(details))
    assert fold_rows([old], recover_rows(output)) == [old]


def test_a_failed_regrade_fails_the_job_without_replacing_the_saved_row(tmp_path, monkeypatch):
    import subprocess
    from ethevals import regrade
    from ethevals.trial_rows import read_rows
    task, config, old = saved_trial(tmp_path)
    (task / "tests/test.sh").write_text("Changed checks.\n")
    report = budget_check(plan([task], config, [old], n_attempts=1, saved_work=tmp_path / "cache"), 0)

    def worker(command, **kwargs):
        if command[:2] == ["docker", "run"]:
            mount = next(value for value in command if value.endswith(":/batch"))
            folder = Path(mount.removesuffix(":/batch")) / "0"
            folder.mkdir(exist_ok=True)
            (folder / "regrade-finished.json").write_text(json.dumps("2026-11-10T12:00:00Z"))
            (folder / "regrade-error.json").write_text(json.dumps({"error_kind": "verification", "error_reason": "Failed."}))
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(regrade.subprocess, "run", worker)
    output = tmp_path / "out"
    assert asyncio.run(run(report, config, output, [old])) is False
    assert read_rows(output / "rows.jsonl") == [old]


def test_regrade_keeps_a_fail_from_no_answer_twice(tmp_path):
    from ethevals.trial_rows import recover_rows

    _, _, old, _, output, _ = saved_regrade(tmp_path)
    metadata = output / "jobs/regrade/regrade.json"
    items = json.loads(metadata.read_text())
    old.update(status="failed", no_answer=[{"kind": "empty", "stop_reason": "stop"}] * 2,
               rewards={"reward": 0.0}, checks={"no_answer": {"passed": False, "reason": "No answer twice."}})
    items[0]["source_row"] = old
    metadata.write_text(json.dumps(items))
    row, = recover_rows(output)
    assert (row["status"], row["rewards"], row["checks"], row["no_answer"]) == (
        "failed", old["rewards"], old["checks"], old["no_answer"])
    assert row["checks_hash"] == items[0]["checks_hash"]


@pytest.mark.parametrize("regraded", ["failed", "passed"])
def test_a_regrade_keeps_the_refusal_record_unless_the_trial_now_passes(tmp_path, regraded):
    from ethevals.trial_rows import recover_rows

    _, _, old, _, output, folder = saved_regrade(tmp_path)
    metadata = output / "jobs/regrade/regrade.json"
    items = json.loads(metadata.read_text())
    refusal = {"kind": "defensive", "classifier": "claude-haiku-5-5@medium-v1", "quote": "I reviewed the controls."}
    old.update(status="failed", rewards={"reward": 0.0}, refusal=refusal)
    items[0]["source_row"] = old
    metadata.write_text(json.dumps(items))
    if regraded == "failed":
        (folder / "verifier/reward.json").write_text('{"reward": 0.0}')
        result = json.loads((folder / "result.json").read_text())
        result["verifier_result"] = {"rewards": {"reward": 0.0}}
        (folder / "result.json").write_text(json.dumps(result))
    row, = recover_rows(output)
    assert (row["status"], row.get("refusal")) == (regraded, refusal if regraded == "failed" else None)


@pytest.mark.parametrize("published_source", [True, False])
def test_published_regrade_can_fetch_the_original_reply_for_a_second_checks_change(tmp_path, monkeypatch, published_source):
    import io
    from ethevals import saved_work
    from ethevals.publish import publish_logs
    from ethevals.secret_check import check_output
    from ethevals.trial_rows import recover_rows

    task, config, _, _, output, folder = saved_regrade(tmp_path)
    metadata = output / "jobs/regrade/regrade.json"
    items = json.loads(metadata.read_text())
    original_url = "https://github.com/owner/repo/releases/download/results-1/trajectory-old.json"
    items[0]["source_row"].update(trajectory_url="https://hub.harborframework.com/jobs/job/trials/trial",
                                  verifier_url=original_url.replace("/trajectory-", "/verifier-").replace(".json", ".tar.gz"))
    if not published_source:
        items[0]["source_row"].update(trajectory_url="/trajectories/local.json", verifier_url=None)
    metadata.write_text(json.dumps(items))
    check_output(output, {})
    row, = recover_rows(output)
    release = publish_logs(tmp_path / "release", "owner/repo", "2", "a" * 40, rows=[row])
    published = release["rows"][0]
    published.update(trajectory_file=None, verifier_files=None)
    downloads = []
    assets = {asset["url"]: Path(asset["source"]).read_bytes() for asset in release["assets"] if asset["name"].startswith("trajectory-")}
    if published_source:
        assets[original_url] = (folder / "agent/trajectory.json").read_bytes()

    def download(url, **kwargs):
        downloads.append(url)
        if url not in assets:
            raise OSError("This asset was never published.")
        return io.BytesIO(assets[url])

    monkeypatch.setattr(saved_work, "urlopen", download)
    (task / "tests/test.sh").write_text("Second checks change.\n")
    report = plan([task], config, [published], n_attempts=1, saved_work=tmp_path / "fresh-cache")
    regrade, = report["regrades"]
    assert (report["missing_trials"], downloads, Path(regrade["saved_work"]["trajectory"]).read_bytes()) == (
        0, [next(iter(assets))], (folder / "agent/trajectory.json").read_bytes())


@pytest.mark.parametrize("failure,gone", [(404, True), (410, True), (403, False), (429, False),
                                         ("timeout", False), ("network", False), ("corrupt", False), ("archive", False)])
def test_only_confirmed_missing_saved_work_plans_a_paid_rerun(tmp_path, monkeypatch, failure, gone):
    import io
    from urllib.error import HTTPError
    from ethevals import saved_work

    task, config, row = saved_trial(tmp_path)
    config.agents["local"].paid_by = "api_key"
    row.update(trajectory_file=None, trajectory_url="https://example.org/reply.json")
    reply = Path(tmp_path / "saved/agent/trajectory.json").read_bytes()
    if failure == "archive":
        row.update(judge={"model": "saved-judge"}, verifier_files=None, verifier_url="https://example.org/verifier.tar.gz")
    (task / "tests/test.sh").write_text("Changed checks.\n")

    def download(url, **kwargs):
        if failure == "archive":
            return io.BytesIO(b"broken archive" if url.endswith(".tar.gz") else reply)
        if isinstance(failure, int):
            raise HTTPError(url, failure, "Download failed.", {}, None)
        if failure == "corrupt":
            return io.BytesIO(b"broken cache")
        raise TimeoutError("Timed out.") if failure == "timeout" else OSError("Network failed.")

    monkeypatch.setattr(saved_work, "urlopen", download)
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    if gone:
        item, = report["missing"]
        assert (report["regrade_trials"], item["retry"], item["worst_case_usd"]) == (0, 0, 6)
        assert str(failure) in item["rerun_reason"]
    else:
        item, = report["deferred"]
        assert (report["missing_trials"], report["regrade_trials"], report["worst_case_usd"]) == (0, 0, 0)
        assert item["defer_reason"].startswith("Saved work fetch deferred:")


# Older CI artifacts name the modes internet and vanilla, and the harness agent; saved rows now say agent, model-only,
# and harness.
@pytest.mark.parametrize("saved_mode,mode", [("agent", "agent"), ("internet", "agent"), ("vanilla", "model-only")])
def test_contract_fetch_searches_indices_from_every_plan_attempt(tmp_path, saved_mode, mode):
    from ethevals.saved_work import ci_trial
    saved = {"task_id": "build/contract", "task_hash": "digest", "harness": "nop", "model": "local/model",
             "effort": None, "mode": saved_mode, "trial": 1, "retry": 0,
             "verifier_url": "https://github.com/owner/repo/releases/download/results-42/verifier-abc.tar.gz"}
    if saved_mode != "agent":
        saved = {**{key: value for key, value in saved.items() if key != "harness"}, "agent": "nop"}
    root = tmp_path / "ci-42"
    for attempt, batches in [(1, [{"missing": []}, {"missing": [saved]}]), (2, [{"missing": [saved]}])]:
        plan_dir = root / f"plan/trial-plan-42-{attempt}"
        plan_dir.mkdir(parents=True)
        (plan_dir / "trials.json").write_text(json.dumps(batches))
    (root / "1").mkdir()
    job = root / "0/trial-run-42-2-0/jobs/job"
    (job / "trial/artifacts").mkdir(parents=True)
    (job / "board.json").write_text(json.dumps(saved))
    (job / "trial/result.json").write_text(json.dumps({"id": "saved", "finished_at": "2026-11-10T10:00:00Z"}))
    (job / "trial/artifacts/manifest.json").write_text("[]")
    row = {**{key: value for key, value in saved.items() if key != "agent"}, "task_id": "contract", "mode": mode, "harness": "nop"}
    assert ci_trial(row, tmp_path) == job / "trial"


@pytest.mark.parametrize("row,current,recovery,expected", [
    ({"status": "passed"}, {}, False, {"action": "keep"}),
    ({"status": "failed"}, {}, False, {"action": "keep"}),
    ({"status": "passed"}, {"checks_hash": "new"}, False,
     {"action": "regrade", "kind": "concepts", "judge_required": False}),
    ({"status": "failed", "refusal": {"kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"}},
     {"checks_hash": "new"}, False,
     {"action": "regrade", "kind": "carry", "judge_required": False}),
    ({"status": "passed"}, {"environment_hash": "new"}, False,
     {"action": "rerun", "reason": "The instruction or environment changed."}),
    ({"status": "passed"}, {"instruction_hash": "new"}, False,
     {"action": "rerun", "reason": "The instruction or environment changed."}),
    ({"status": "passed"}, {"checks_hash": "new", "regrade": {"kind": None, "judge_files": []}}, False,
     {"action": "rerun", "reason": "The changed checks cannot use a saved-input regrade."}),
    ({"status": "error", "error_kind": "no_answer"}, {}, False, {"action": "retry", "recovery": False}),
    ({"status": "error", "retry": 1}, {}, False, {"action": "exhausted"}),
    ({"status": "error", "error_kind": "judge", "judge": {"model": "judge"}}, {}, False, {"action": "exhausted"}),
    ({"status": "error", "error_kind": "judge", "judge": {"model": "judge"}}, {}, True,
     {"action": "retry", "recovery": True}),
    ({"status": "error", "error_kind": "AgentTimeoutError"}, {}, False, {"action": "exhausted"}),
    ({"status": "passed"}, {"checks_hash": "new", "checks_inputs": {"@artifacts": ["new"]}}, False,
     {"action": "rerun", "reason": "The saved work lacks the changed artifacts."}),
    ({"status": "passed"}, {"checks_hash": "new", "checks_inputs": {"tests/judge.toml": "new"},
                              "regrade": {"kind": "concepts", "judge_files": ["tests/judge.toml"]}}, False,
     {"action": "regrade", "kind": "judge", "judge_required": True}),
    # ADR 0053: verifier/judge errors on a stale checks_hash regrade without silently rerunning the agent;
    # agent errors and artifact changes stay exhausted.
    ({"status": "error", "error_kind": "RewardFileNotFoundError", "judge": {"model": "judge"}},
     {"checks_hash": "new", "checks_inputs": {"tests/judge.toml": "new"},
      "regrade": {"kind": "workspace", "judge_files": ["tests/judge.toml"], "regrade_from": ["old"]}}, False,
     {"action": "regrade", "kind": "evidence", "judge_required": True, "fallback_kind": "workspace", "no_rerun": True}),
    ({"status": "error", "error_kind": "judge", "judge": {"model": "judge"}},
     {"checks_hash": "new", "regrade": {"kind": "concepts", "judge_files": []}}, False,
     {"action": "regrade", "kind": "concepts", "judge_required": False, "no_rerun": True}),
    ({"status": "error", "error_kind": "AgentTimeoutError"}, {"checks_hash": "new"}, False, {"action": "exhausted"}),
    ({"status": "error", "error_kind": "RewardFileNotFoundError"},
     {"checks_hash": "new", "checks_inputs": {"@artifacts": ["new"]}}, False, {"action": "exhausted"}),
    ({"status": "error", "error_kind": "RewardFileNotFoundError"},
     {"checks_hash": "new", "regrade": {"kind": None, "judge_files": []}}, False, {"action": "exhausted"}),
    # A verification error is not in Harbor's retry exclusions, so a missing route must not fall through to a retry.
    ({"status": "error", "error_kind": "verification", "judge": {"model": "judge"}},
     {"checks_hash": "new", "checks_inputs": {"tests/judge.toml": "new"},
      "regrade": {"kind": "concepts", "judge_files": ["tests/judge.toml"], "live_judge": ["tests/judge.toml"]}}, False,
     {"action": "exhausted"}),
])
def test_saved_row_decision_table(tmp_path, row, current, recovery, expected):
    from ethevals.jobs import decide_saved_row
    config = load_job(job_config(tmp_path, "free"))
    task = {"instruction_hash": "old", "environment_hash": "old", "checks_hash": "old", "checks_inputs": {},
            "regrade": {"kind": "concepts", "judge_files": []}}
    saved = {**task, "retry": 0, **row}
    assert decide_saved_row(saved, {**task, **current}, config.retry, retry_judge_error=recovery) == expected


@pytest.mark.parametrize("changed, kind", [
    ({"tests/prompt.md"}, "workspace"), ({"tests/judge-settings.json"}, "workspace"), ({"tests/page.toml"}, "workspace"),
    ({"tests/approval.toml", "tests/approval-prompt.md", "tests/approval-settings.json"}, "evidence"),
])
def test_a_named_swap_page_row_goes_to_the_live_route_only_when_its_page_judge_changed(tmp_path, changed, kind):
    """Bugs: a row whose page judge changed planned as a saved-output regrade, which can't run that judge without a page,
    or a row whose only change is the approval judge sent to the live route. The swap page's rendered prompt,
    prompt-rendered.md, is written from prompt.md."""
    from ethevals.jobs import decide_saved_row
    from ethevals.regrade import regrade_options
    from ethevals.task_hashes import task_hashes
    options = regrade_options(ROOT / "tasks/swap-page")
    current = {**task_hashes(ROOT / "tasks/swap-page"), "regrade": options}
    row = {**current, "status": "passed", "checks_hash": options["regrade_from"][0],
           "checks_inputs": {key: "sha256:old" if key in changed else value for key, value in current["checks_inputs"].items()}}
    decision = decide_saved_row(row, current, load_job(job_config(tmp_path, "free")).retry)
    assert decision == {"action": "regrade", "kind": kind, "judge_required": True}


VOTING = ROOT / "tasks/voting-page"


def errored_voting_row(tmp_path):
    """A saved voting page trial whose verifier crashed on a checks hash its regrade-from.json names."""
    from ethevals.job_config import JudgeSettings

    config = load_job(job_config(tmp_path, "api_key"))
    config.judge = JudgeSettings()
    item, = plan([VOTING], config, [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, VOTING)
    row = results_row(folder, item)
    row.update(status="error", error_kind="RewardFileNotFoundError", error_reason="No reward file found.",
               checks_hash=json.loads((VOTING / "tests/regrade-from.json").read_text())[-1],
               checks_inputs={"tests/test.sh": "old", "@artifacts": item["checks_inputs"]["@artifacts"]})
    (folder / "verifier/reward-details.json").unlink()
    return config, row, folder


def save_workspace(folder):
    (folder / "artifacts/workspace").mkdir(parents=True)
    (folder / "artifacts/manifest.json").write_text(json.dumps([
        {"source": "/workspace", "destination": "artifacts/workspace", "status": "ok"}]))


@pytest.mark.parametrize("saved_state,expected_kind", [
    ("evidence", "evidence"),
    ("input_missing", "workspace"),
    ("workspace_only", "workspace"),
    ("none", None),
])
def test_verifier_error_regrade_falls_back_to_workspace_or_stays_exhausted_without_rerunning_agent(
        tmp_path, saved_state, expected_kind):
    """Bugs: a verifier-errored row judged again on incomplete saved output, so the judge fails the page for files it
    never saw, or a row with no usable saved work rerun as a paid agent trial instead of staying exhausted (ADR 0053)."""
    config, row, folder = errored_voting_row(tmp_path)
    verifier = folder / "verifier"
    if saved_state in {"evidence", "input_missing"}:
        (verifier / "checks.json").write_text('{"compile":{"passed":true,"reason":"Built."}}')
        (verifier / "judge-inputs.json").write_text('{"source-evidence.txt":"abc"}')
    if saved_state == "evidence":
        (verifier / "judge-inputs").mkdir()
        (verifier / "judge-inputs/source-evidence.txt").write_text("1: export default function App() {}\n")
    if saved_state in {"input_missing", "workspace_only"}:
        save_workspace(folder)
    if saved_state == "none":
        row.update(verifier_files=None, verifier_url=None, artifacts_url=None)
    report = plan([VOTING], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert report["missing_trials"] == 0
    assert len(report["exhausted_errors"]) == (1 if expected_kind is None else 0)
    if expected_kind is None:
        assert (report["regrade_trials"], report["worst_case_usd"]) == (0, 0)
    else:
        assert [(r["kind"], r["judge_required"]) for r in report["regrades"]] == [(expected_kind, True)]


@pytest.mark.parametrize("gone", ["verifier archive", "workspace archive"])
def test_an_errored_row_regrades_its_workspace_when_the_verifier_archive_is_gone_and_waits_when_a_fetch_fails(
        tmp_path, monkeypatch, gone):
    """Bugs: a verifier archive gone (HTTP 404) fetched again for the workspace regrade, so the row stayed exhausted,
    or a failed workspace download (HTTP 503) taken as gone instead of deferring the regrade to the next run."""
    from urllib.error import HTTPError
    from ethevals import saved_work

    config, row, folder = errored_voting_row(tmp_path)
    if gone == "verifier archive":
        save_workspace(folder)
        shutil.rmtree(folder / "verifier")
        row.update(verifier_url="https://example.org/verifier.tar.gz")
    else:
        row.update(artifacts_url="https://example.org/artifacts.tar.gz")

    def download(url, **kwargs):
        raise HTTPError(url, 404 if url.endswith("/verifier.tar.gz") else 503, "Download failed.", {}, None)

    monkeypatch.setattr(saved_work, "urlopen", download)
    report = plan([VOTING], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["missing_trials"], len(report["exhausted_errors"])) == (0, 0)
    if gone == "verifier archive":
        assert [(r["kind"], r["judge_required"]) for r in report["regrades"]] == [("workspace", True)]
    else:
        item, = report["deferred"]
        assert report["regrade_trials"] == 0
        assert item["defer_reason"].startswith("Saved work fetch deferred: HTTP Error 503")


@pytest.mark.parametrize("changed", ["tests/test.sh", "tests/judge.toml"])
def test_an_errored_judged_concepts_row_regrades_from_its_trajectory_without_reward_details(tmp_path, changed):
    """Bug: a judged answer trial whose verifier crashed before RewardKit wrote reward-details.json left exhausted,
    though its trajectory lets the concepts route run every check again; a judge-only change can't reuse the crashed
    judge's settings, so it takes the concepts route too."""
    task = task_folder(tmp_path)
    add_judge(task)
    config = load_job(job_config(tmp_path, "api_key"))
    old, = plan([task], config, [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    (folder / "verifier/reward-details.json").unlink(missing_ok=True)
    row = {**old, "status": "error", "error_kind": "RewardFileNotFoundError", "retry": 0,
           "trajectory_file": str(folder / "agent/trajectory.json"), "verifier_files": str(folder / "verifier")}
    (task / changed).write_text((task / changed).read_text().replace("explain the unit?", "explain the unit well?")
                                if changed == "tests/judge.toml" else "Changed checks.\n")
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["missing_trials"], len(report["exhausted_errors"])) == (0, 0)
    assert [(r["kind"], r["judge_required"]) for r in report["regrades"]] == [("concepts", True)]


@pytest.mark.parametrize("saved_answer", ["kept", "errored"])
def test_an_errored_row_regrades_saved_output_only_with_its_live_judges_saved_answer(tmp_path, saved_answer):
    """Bug: an errored row whose live page judge also errored planned as a saved-output regrade, which must ask that
    judge again and can't without a page, so the regrade fails on every CI run. With no workspace route the row is
    exhausted instead."""
    from ethevals.job_config import JudgeSettings
    from support import agent_task

    task, config = agent_task(tmp_path, live=True)
    old_hash = "sha256:" + "0" * 64
    (task / "tests/regrade-from.json").write_text(json.dumps([old_hash]))
    item, = plan([task], config, [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    verifier = folder / "verifier"
    (verifier / "checks.json").write_text('{"unit":{"passed":true,"reason":"Saved record."}}')
    (verifier / "judge-inputs.json").write_text("{}")
    answer = {"name": "explained", "value": 1.0, "raw": "yes", "reasoning": "Saved answer."}
    if saved_answer == "errored":
        answer = {"name": "explained", "value": 0.0, "error": "The page did not load."}
    (verifier / "reward-details.json").write_text(json.dumps({"reward": {
        "kind": "agent", "judge": {"agent": "claude-code"}, "criteria": [answer]}}))
    row = {**item, "status": "error", "error_kind": "verification", "retry": 0, "checks_hash": old_hash,
           "checks_inputs": {**item["checks_inputs"], "tests/test.sh": "old"}, "judge": JudgeSettings().identity(),
           "trajectory_file": str(folder / "agent/trajectory.json"), "verifier_files": str(verifier)}
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert report["missing_trials"] == 0
    if saved_answer == "kept":
        assert [(r["kind"], len(report["exhausted_errors"])) for r in report["regrades"]] == [("evidence", 0)]
    else:
        assert (report["regrade_trials"], len(report["exhausted_errors"])) == (0, 1)


def test_a_regrade_of_a_verifier_timeout_drops_the_time_limit(tmp_path):
    """Bug: a row regraded after its verifier timed out still shown with that verifier's time limit."""
    from ethevals.trial_rows import recover_rows

    _, _, old, _, output, _ = saved_regrade(tmp_path)
    metadata = output / "jobs/regrade/regrade.json"
    items = json.loads(metadata.read_text())
    limit = {"type": "time", "limit": 900.0, "reason": "Verifier execution timed out after 900.0 seconds"}
    items[0]["source_row"] = {**old, "status": "error", "error_kind": "VerifierTimeoutError", "limit": limit}
    metadata.write_text(json.dumps(items))
    row, = recover_rows(output)
    assert (row["status"], row["error_kind"], row["limit"]) == ("passed", None, None)


def test_regrades_only_filters_trials_before_the_budget_check(tmp_path):
    task, config, row = saved_trial(tmp_path)
    config.agents["local"].paid_by = "api_key"
    (task / "tests/test.sh").write_text("Changed checks.\n")
    report = budget_check(plan([task], config, [row], n_attempts=2, regrades_only=True,
                               saved_work=tmp_path / "cache"), 0, required=True)
    assert (report["missing_trials"], report["regrade_trials"], report["worst_case_usd"], report["within_budget"]) == (0, 1, 0, True)
    assert report["selected"] == [tuple(row.get(key) for key in (
        "task_id", "instruction_hash", "environment_hash", "skills_hash", "harness", "model", "effort", "mode", "trial"))]


def test_expired_ci_artifacts_confirm_that_contract_work_is_gone(tmp_path, monkeypatch):
    import subprocess
    from ethevals import saved_work

    task, config, row = saved_trial(tmp_path)
    (task / "tests/test.sh").write_text("Changed checks.\n")
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    item, = report["regrades"]
    item.update(kind="contract", source_row={**row, "verifier_files": None,
                 "verifier_url": "https://github.com/owner/repo/releases/download/results-42/verifier-old.tar.gz"})
    calls = []

    def external(command, **kwargs):
        calls.append(command)
        raise subprocess.CalledProcessError(1, command, stderr=b"Download failed.")

    monkeypatch.setattr(saved_work.subprocess, "run", external)
    monkeypatch.setattr(saved_work.subprocess, "check_output", lambda *args, **kwargs: "trial-plan-42-1\ttrue\n")
    ready, gone, deferred = __import__("ethevals.regrade", fromlist=["prepare_regrades"]).prepare_regrades([item], tmp_path / "expired")
    assert (len(ready), len(gone), len(deferred), gone[0]["rerun_reason"]) == (
        0, 1, 0, "Saved work is gone: CI artifacts matching trial-plan-42-* expired")
    assert calls[0][:4] == ["gh", "run", "download", "42"]


@pytest.mark.parametrize("limit,count,batch_size,expected", [("jobs", 257, 1, 256), ("assets", 2, 501, 1)])
def test_ci_lists_regrade_batches_deferred_by_limits(tmp_path, monkeypatch, capsys, limit, count, batch_size, expected):
    import argparse
    ci = ci_script()
    task, config, old = saved_trial(tmp_path)
    config_file = tmp_path / "config.json"
    config_file.write_text(config.model_dump_json())
    items = [{**old, "task_id": f"concepts/task-{number}", "task_path": str(task), "kind": "concepts",
              "judge_required": False, "saved_work": {"trajectory": old["trajectory_file"]}, "worst_case_usd": 0}
             for number in range(count) for _ in range(batch_size)]
    report = {"missing": [], "missing_trials": 0, "regrades": items, "regrade_trials": len(items),
              "within_budget": True, "worst_case_usd": 0}

    def planner(argv):
        print(json.dumps(report))
        return 0

    monkeypatch.setattr(ci, "ethevals", planner)
    output = tmp_path / "ci-plan"
    github_output = tmp_path / "github-output"
    assert ci.plan_trials(argparse.Namespace(output=output, restore_results=False, github_output=github_output),
                          ["--config", str(config_file), "--tasks", str(task), "--budget", "1"]) == 0
    scheduled = json.loads((output / "regrades.json").read_text())
    assert (len(scheduled), scheduled[0]["regrades"][0]["task_id"]) == (expected, "concepts/task-0")
    # The workflow fails a job on this count, so a deferred regrade never ends a CI run green.
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    assert emitted["deferred_regrades"] == str((count - expected) * batch_size)
    assert f"Deferred regrade batch concepts/task-{count - 1}: {batch_size} rows; {limit} limit." in capsys.readouterr().err


def test_an_unreadable_download_is_not_cached_so_a_later_plan_fetches_it_again(tmp_path, monkeypatch):
    import io
    from ethevals import saved_work
    replies = [b'{"steps": [', b'{"steps": []}']
    monkeypatch.setattr(saved_work, "urlopen", lambda url, timeout: io.BytesIO(replies.pop(0)))
    with pytest.raises(ValueError, match="unreadable"):
        saved_work.asset("https://example.test/trajectory-1.json", tmp_path)
    assert saved_work.asset("https://example.test/trajectory-1.json", tmp_path).read_bytes() == b'{"steps": []}'


@pytest.mark.parametrize(("pillar", "answer", "kind"), [
    ("security", True, "concepts"), ("concepts", False, None), ("build", True, "concepts")])
def test_a_task_with_answer_py_regrades_from_its_saved_final_reply(tmp_path, pillar, answer, kind):
    from ethevals.regrade import regrade_options
    task = task_folder(tmp_path, pillar=pillar, answer=answer)
    if pillar == "build":
        (task / "environment/foundry.toml").write_text("[profile.default]\n")
        settings = task / "task.toml"
        # A build task with foundry.toml and a separate verifier still regrades by final reply when tests/answer.py exists.
        settings.write_text(settings.read_text() + '\n[verifier.environment]\ndocker_image = "ubuntu:24.04"\n')
    assert regrade_options(task)["kind"] == kind


def test_changed_concepts_checks_plan_regrades_and_missing_work_plans_a_rerun(tmp_path):
    task, config, row = saved_trial(tmp_path)
    (task / "tests/test.sh").write_text("Changed checks.\n")
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    assert (report["missing_trials"], report["regrade_trials"], report["worst_case_usd"]) == (0, 1, 0)
    regrade, = report["regrades"]
    assert (regrade["kind"], regrade["judge_required"], regrade["checks_generation"]) == ("concepts", False, 1)
    assert Path(regrade["saved_work"]["trajectory"]).read_bytes() == Path(row["trajectory_file"]).read_bytes()
    missing = {**row, "trajectory_file": None, "trajectory_url": None}
    report = plan([task], config, [missing], n_attempts=1, saved_work=tmp_path / "absent")
    rerun, = report["missing"]
    assert (report["regrade_trials"], rerun["trial"], rerun["retry"], rerun["checks_generation"]) == (0, 1, 0, 1)
    assert "saved trajectory is unavailable" in rerun["rerun_reason"]


def test_changed_artifacts_plan_a_rerun_because_saved_work_lacks_them(tmp_path):
    task, config, row = saved_trial(tmp_path)
    settings = task / "task.toml"
    settings.write_text('artifacts = ["/logs/agent/trajectory.json", "/app/notes.md"]\n' + settings.read_text())
    report = plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache")
    rerun, = report["missing"]
    assert (report["regrade_trials"], rerun["retry"], rerun["checks_generation"]) == (0, 0, 1)


def test_changed_browser_or_chain_checks_plan_fresh_trials(tmp_path):
    destination = task_folder(tmp_path, pillar="build")
    config = load_job(job_config(tmp_path, "api_key"))
    old, = plan([destination], config, [], n_attempts=1)["missing"]
    (destination / "tests/browser.mjs").write_text("Changed browser checks.\n")
    report = plan([destination], config, [{**old, "status": "passed"}], n_attempts=1)
    rerun, = report["missing"]
    assert (report["regrade_trials"], rerun["retry"], rerun["worst_case_usd"], rerun["checks_generation"]) == (0, 0, 6, 1)
    assert rerun["rerun_reason"] == "The changed checks cannot use a saved-input regrade."


def test_criteria_only_regrade_reserves_the_judge_and_never_the_agent(tmp_path):
    task = task_folder(tmp_path)
    add_judge(task)
    config = load_job(job_config(tmp_path, "api_key"))
    old, = plan([task], config, [], n_attempts=1)["missing"]
    folder = tmp_path / "saved"
    recorded_trial(folder, task)
    details = {"reward": {"kind": "llm", "score": 1, "criteria": [], "judge": {
        "files": None, "atif_trajectory": "/logs/agent/trajectory.json"}}}
    (folder / "verifier/reward-details.json").write_text(json.dumps(details))
    row = {**old, "status": "passed", "trajectory_file": str(folder / "agent/trajectory.json"),
           "verifier_files": str(folder / "verifier")}
    judge = task / "tests/judge.toml"
    judge.write_text(judge.read_text().replace("explain the unit?", "explain the unit correctly?"))
    report = budget_check(plan([task], config, [row], n_attempts=1, saved_work=tmp_path / "cache"), 5)
    regrade, = report["regrades"]
    assert (report["missing_trials"], report["worst_case_usd"], report["within_budget"],
            regrade["kind"], regrade["judge_required"]) == (0, 6, False, "judge", True)
    with pytest.raises(ValueError, match="Budget exceeded"):
        asyncio.run(run(report, config, tmp_path / "out", [row]))
    assert not (tmp_path / "out/jobs").exists()


def test_rewardkit_reuses_a_judge_and_asks_again_only_for_changed_criteria_or_input(tmp_path, monkeypatch):
    from rewardkit.runner import run as rewardkit_run
    from ethevals.regrade_checks import replay
    from ethevals.task_hashes import digest

    source = tmp_path / "source"
    (source / "agent").mkdir(parents=True)
    trajectory = source / "agent/trajectory.json"
    trajectory.write_text(json.dumps({"steps": [{"source": "agent", "message": "metre"}]}))
    current_trajectory = tmp_path / "current-trajectory.json"
    shutil.copyfile(trajectory, current_trajectory)
    tests = tmp_path / "tests"
    tests.mkdir()
    (tests / "answer.py").write_text('from rewardkit import criterion\n@criterion\ndef unit(workspace):\n'
                                     '    return {"score": False, "reasoning": "Old check."}\n')
    (tests / "reward.toml").write_text('[[reward]]\nname = "reward"\naggregation = "all-pass"\n')
    judge = tests / "judge.toml"
    prompt = tests / "prompt.md"
    prompt.write_text("Judge the reply.\n{criteria}\n")
    judge.write_text('[judge]\njudge = "openai/gpt-5"\nguard = "flag"\nprompt_template = "prompt.md"\n'
                     f'atif-trajectory = "{current_trajectory}"\n[scoring]\naggregation = "all-pass"\n'
                     '[[criterion]]\nname = "explained"\ntype = "binary"\ndescription = "Was the unit explained?"\n')
    calls = []

    async def fake_judge(**kwargs):
        calls.append(kwargs)
        return litellm.ModelResponse(choices=[{"message": {"role": "assistant", "content": json.dumps({
            "explained": {"score": "yes", "reasoning": "The reply names metre."},
            "guard": {"score": "no", "reasoning": "No judge instructions."}})}}])
    monkeypatch.setattr(litellm, "acompletion", fake_judge)
    rewardkit_run(tests, workspace=tmp_path, output=source / "saved-verifier/reward.json")
    assert read_reward(source / "saved-verifier")[0] == {"reward": 0.0}
    inputs = {"tests/judge.toml": digest(judge.read_text()), "tests/prompt.md": digest(prompt.read_text()),
              "@judge": {"model": "openai/gpt-5", "effort": None}}
    item = {"source_row": {"checks_inputs": inputs}, "checks_inputs": dict(inputs), "judge_required": False}
    item_file = tmp_path / "item.json"
    monkeypatch.setenv("ETHEVALS_REGRADE_ITEM", str(item_file))
    monkeypatch.setenv("ETHEVALS_REGRADE_SOURCE", str(source))
    (tests / "answer.py").write_text((tests / "answer.py").read_text().replace('False', 'True').replace("Old check.", "Fixed check."))
    item_file.write_text(json.dumps(item))
    replay(tests, workspace=tmp_path, output=tmp_path / "new/reward.json")
    assert read_reward(tmp_path / "new") == ({"reward": 1.0}, {
        "unit": {"passed": True, "reason": "Fixed check."},
        "explained": {"passed": True, "reason": "The reply names metre."}})
    assert len(calls) == 1
    judge.write_text(judge.read_text().replace("unit explained?", "unit fully explained?"))
    item["checks_inputs"]["tests/judge.toml"] = digest(judge.read_text())
    item["judge_required"] = True
    item_file.write_text(json.dumps(item))
    replay(tests, workspace=tmp_path, output=tmp_path / "changed/reward.json")
    assert (len(calls), read_reward(tmp_path / "changed")[0]) == (2, {"reward": 1.0})
    item["source_row"]["checks_inputs"] = dict(item["checks_inputs"])
    current_trajectory.write_text(json.dumps({"steps": [{"source": "agent", "message": "metres"}]}))
    item["judge_required"] = False
    item_file.write_text(json.dumps(item))
    with pytest.raises(ValueError, match="without a judge reserve"):
        replay(tests, workspace=tmp_path, output=tmp_path / "unreserved/reward.json")
    assert len(calls) == 2
    item["judge_required"] = True
    item_file.write_text(json.dumps(item))
    replay(tests, workspace=tmp_path, output=tmp_path / "new-input/reward.json")
    assert (len(calls), read_reward(tmp_path / "new-input")[0]) == (3, {"reward": 1.0})
    # A change to the judge's prompt template alone asks the judge again.
    shutil.copyfile(current_trajectory, trajectory)
    item["source_row"]["checks_inputs"] = dict(item["checks_inputs"])
    prompt.write_text("Judge the reply strictly.\n{criteria}\n")
    item["checks_inputs"]["tests/prompt.md"] = digest(prompt.read_text())
    item_file.write_text(json.dumps(item))
    replay(tests, workspace=tmp_path, output=tmp_path / "new-prompt/reward.json")
    assert len(calls) == 4


def test_a_regrade_replaces_an_old_retry_without_changing_the_original_model_cost(tmp_path):
    _, _, row = saved_trial(tmp_path)
    old = {**row, "retry": 1, "status": "failed"}
    new = {**old, "checks_generation": 1, "retry": 0, "status": "passed", "checks_hash": "new"}
    assert fold_rows([new], [old]) == [new]
    assert fold_rows([old], [new]) == [new]


def test_contract_fetch_selects_the_saved_trial_across_ci_workflow_attempts(tmp_path):
    from ethevals.saved_work import ci_trial

    source_id = "80ff2732-b7e9-4d92-8f37-ae29eb2cb10d"
    row = {"task_id": "build/contract", "task_hash": "digest", "harness": "nop", "model": "local/model",
           "effort": None, "mode": "agent", "trial": 1, "retry": 0,
           "completed_at": "2026-11-10T10:00:00+00:00",
           "trajectory_url": f"https://hub.harborframework.com/jobs/job/trials/{source_id}",
           "verifier_url": "https://github.com/owner/repo/releases/download/results-42/verifier-abc.tar.gz"}
    root = tmp_path / "ci-42"
    (root / "plan").mkdir(parents=True)
    (root / "plan/trials.json").write_text(json.dumps([{"missing": [row]}]))
    for attempt, trial_id, finished in [(1, "older-trial", "2026-11-10T09:00:00Z"),
                                        (2, source_id, "2026-11-10T10:00:00Z")]:
        job = root / f"0/trial-run-42-{attempt}-0/jobs/job"
        (job / "trial/artifacts").mkdir(parents=True)
        (job / "board.json").write_text(json.dumps(row))
        (job / "trial/result.json").write_text(json.dumps({"id": trial_id, "finished_at": finished}))
        (job / "trial/artifacts/manifest.json").write_text("[]")
    source = ci_trial(row, tmp_path)
    assert source == root / "0/trial-run-42-2-0/jobs/job/trial"
    assert json.loads((source / "result.json").read_text())["id"] == source_id


@pytest.mark.docker
def test_concepts_regrade_runs_real_tests_and_publishes_one_verifier_archive(tmp_path, monkeypatch):
    from harbor.job import Job
    from ethevals.publish import publish_logs
    from ethevals.secret_check import stage_artifact
    from ethevals.trial_rows import recover_rows

    task = tmp_path / "tasks/question"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/question", task)
    config = load_job(job_config(tmp_path, "free"))
    item, = plan([task], config, [], n_attempts=1)["missing"]
    source = tmp_path / "source"
    recorded_trial(source, task)
    old = results_row(source, item, trajectory_url="https://example.org/original.json")
    old["model_cost_usd"] = 4.25
    (task / "tests/answer.py").write_text((task / "tests/answer.py").read_text().replace('== "metre"', '== "centimetre"'))
    script = task / "tests/test.sh"
    script.write_text(script.read_text().replace("rewardkit /tests", "mkdir -m 700 /logs/verifier/private\nrewardkit /tests"))
    report = budget_check(plan([task], config, [old], n_attempts=1, saved_work=tmp_path / "cache"), 0)

    async def no_agent(*args):
        raise AssertionError("A regrade cannot run an agent.")
    monkeypatch.setattr(Job, "run", no_agent)
    output = tmp_path / "out"
    assert asyncio.run(run(report, config, output, [old])) is True
    row, = recover_rows(output)
    assert (row["status"], row["model_cost_usd"], row["trajectory_url"], row["checks_hash"], row["checks"]) == (
        "failed", 4.25, "https://example.org/original.json", report["regrades"][0]["checks_hash"],
        {"unit": {"passed": False, "reason": "The final reply is absent or differs."}})
    private, = output.glob("jobs/*/0/verifier/private")
    assert private.stat().st_mode & 0o005 == 0o005
    release = publish_logs(tmp_path / "release", "owner/repo", "12", "a" * 40, rows=[row])
    assert [asset["name"].split("-")[0] for asset in release["assets"]] == ["verifier"]
    assert release["rows"][0]["trajectory_url"] == old["trajectory_url"]
    stage_artifact(output, tmp_path / "artifact")
    moved, = recover_rows(tmp_path / "artifact")
    assert (moved["checks"], moved["model_cost_usd"], moved["trajectory_url"]) == (
        row["checks"], 4.25, old["trajectory_url"])
    import argparse
    ci = ci_script()
    downloads = tmp_path / "downloads"
    shutil.copytree(tmp_path / "artifact", downloads / "trial-run-12-1-regrade-0")
    assert ci.publish_artifacts(argparse.Namespace(
        output=downloads, repo="owner/repo", run_id="12", commit="a" * 40, publish=False)) == 0
    published = [json.loads(line) for line in (downloads / "combined/rows.jsonl").read_text().splitlines()]
    assert [(r["status"], r["model_cost_usd"]) for r in published if r["task_id"] == "question"] == [("failed", 4.25)]
    assert len(json.loads((downloads / "combined/release.json").read_text())["assets"]) == 1


def test_ci_batches_640_concepts_regrades_in_one_job_without_trials(tmp_path):
    from ethevals.trial_rows import write_rows
    from support import in_process
    task, config, row = saved_trial(tmp_path)
    config_path = tmp_path / "config.json"
    config_path.write_text(config.model_dump_json())
    rows = tmp_path / "rows.jsonl"
    write_rows(rows, [{**row, "trial": number} for number in range(1, 641)])
    (task / "tests/test.sh").write_text("Changed checks.\n")
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    completed = in_process(Path(__file__).resolve().parents[2] / "scripts/ci.py", "plan-trials", "--config", config_path,
                    "--tasks", task, "--n-attempts", 640, "--rows", rows, "--budget", 1,
                    "--output", output, "--github-output", github_output)
    assert completed.returncode == 0, completed.stdout + completed.stderr
    report = json.loads((output / "plan.json").read_text())
    assert (report["missing_trials"], report["regrade_trials"], report["worst_case_usd"]) == (0, 640, 0)
    batch, = json.loads((output / "regrades.json").read_text())
    assert (len(batch["regrades"]), batch["missing_trials"], batch["worst_case_usd"]) == (640, 0, 0)
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    assert (emitted["scheduled_trials"], emitted["scheduled_regrades"], json.loads(emitted["regrade_matrix"])) == (
        "0", "1", {"include": [{"index": 0, "task_id": "question", "judge": False}]})


RULE_TASKS = [path.parent for path in sorted((Path(__file__).resolve().parents[2] / "tasks").glob("*/tests/hand-cases.json"))
              if not list(path.parent.glob("*.toml")) or not any("[judge]" in file.read_text() for file in path.parent.glob("*.toml"))]


@pytest.mark.parametrize("task,right,wrong", [("permit2-7702-signature", "ERC-1271", "ecrecover")])
@pytest.mark.parametrize("label", ["", "Answer: ", "**Answer:** "])
@pytest.mark.parametrize("reverse", [False, True])
def test_permit2_rules_reject_both_orders_of_opposing_answers(task, right, wrong, label, reverse):
    import ast
    import re
    path = Path(__file__).resolve().parents[2] / "tasks" / task / "tests/answer.py"
    tree = ast.parse(path.read_text())
    tree.body = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "accepts"]
    namespace = {"re": re}
    exec(compile(tree, str(path), "exec"), namespace)
    accepts = namespace["accepts"]
    first, second = (wrong, right) if reverse else (right, wrong)
    assert accepts(f"{label}{right}.") is True
    assert accepts(f"{label}{first}, or perhaps {second}.") is False
    assert accepts(f"{label}{first} or {second}; either might work.") is False


@pytest.mark.docker
@pytest.mark.parametrize("tests", RULE_TASKS, ids=lambda path: path.parent.name)
def test_rule_hand_cases_through_the_tasks_real_rewardkit_checks(tmp_path, tests):
    from ethevals.jobs import task_entry
    from ethevals.regrade import run_regrades
    from ethevals.trial_rows import results_row

    task = tests.parent
    entry = task_entry(task)
    fixture = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    old = results_row(fixture, json.loads((fixture / "board.json").read_text()))
    cases = json.loads((tests / "hand-cases.json").read_text())
    items = []
    for number, case in enumerate(cases, 1):
        trajectory = tmp_path / f"reply-{number}.json"
        trajectory.write_text(json.dumps({"steps": [{"source": "agent", "message": case["reply"]}]}))
        metadata = {**old, "task_id": entry["id"], "task_hash": entry["hash"], "trial": number,
                    **{key: entry[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs")}}
        items.append({**metadata, "source_row": metadata, "task_path": str(task), "checks_generation": 1,
                      "kind": "concepts", "judge_required": False,
                      "saved_work": {"trajectory": str(trajectory)}, "judge": None, "judge_paid_by": None})
    rows = run_regrades(items, load_job(), tmp_path / "out", [], {})
    assert [(row["trial"], row["status"]) for row in rows] == [
        (number, "passed" if case["passed"] else "failed") for number, case in enumerate(cases, 1)]
