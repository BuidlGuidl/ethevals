import json
from pathlib import Path
import re
import shutil
import tarfile

import pytest

from support import add_judge, ci_script, cli, in_process, job_config, recorded_trial, task_folder


ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(("plan_attempt", "matrix_attempt", "expected_name"), [
    (1, 2, "trial-plan-40826749924-1"),
    (3, 4, "trial-plan-40826749924-3"),
])
def test_matrix_downloads_its_plan_artifact(plan_attempt, matrix_attempt, expected_name):
    import yaml

    jobs = yaml.safe_load((ROOT / ".github/workflows/results.yml").read_text())["jobs"]
    upload = next(step for step in jobs["plan"]["steps"]
                  if step.get("uses", "").startswith("actions/upload-artifact@"))
    download = next(step for step in jobs["api-trials"]["steps"]
                    if step.get("uses", "").startswith("actions/download-artifact@"))

    # Resolve only dotted context references in artifact names and job outputs.
    def expand(value, context):
        return re.sub(r"\$\{\{\s*([\w.]+)\s*\}\}", lambda match: context[match[1]], value)

    plan_context = {"github.run_id": "40826749924", "github.run_attempt": str(plan_attempt)}
    uploaded_name = expand(upload["with"]["name"], plan_context)
    # The download step names one plan output. Follow that one to the name the plan CI job gives it.
    output = re.fullmatch(r"\$\{\{\s*needs\.plan\.outputs\.(\w+)\s*\}\}", download["with"]["name"])
    assert output, "A trial CI job must download the artifact that an output of the plan CI job names"
    matrix_context = {"github.run_id": "40826749924", "github.run_attempt": str(matrix_attempt),
                      f"needs.plan.outputs.{output[1]}": expand(jobs["plan"]["outputs"][output[1]], plan_context)}
    downloaded_name = expand(download["with"]["name"], matrix_context)
    assert uploaded_name == expected_name
    assert downloaded_name == uploaded_name


def test_paid_workflow_limits_secrets_to_the_steps_that_use_them():
    import yaml

    source = (ROOT / ".github/workflows/results.yml").read_text()
    workflow = yaml.safe_load(source)
    exposed = {}
    for job_name, job in workflow["jobs"].items():
        for step in job["steps"]:
            environment = {**workflow.get("env", {}), **job.get("env", {}), **step.get("env", {})}
            secrets = {key: value for key, value in environment.items() if "secrets." in value}
            if secrets:
                exposed[job_name, step.get("name", step.get("uses", step.get("run")))] = secrets
    rpc_names = ["MAINNET_RPC_URL", "BASE_RPC_URL"]
    trial_names = ["CLAUDE_CODE_OAUTH_TOKEN", "CODEX_AUTH_JSON", "OPENROUTER_API_KEY",
                   "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "EXA_API_KEY", *rpc_names]
    assert exposed == {
        ("plan", "Check the budget and emit the matrix"): {name: "${{ secrets." + name + " }}" for name in rpc_names},
        **{(job, "Run one planned trial"): {name: "${{ secrets." + name + " }}" for name in trial_names}
           for job in ("api-trials", "claude-code-trials", "codex-trials")},
        **{(job, "Upload checked trials to Harbor Hub"): {"HARBOR_API_KEY": "${{ secrets.HARBOR_API_KEY }}"}
           for job in ("api-trials", "claude-code-trials", "codex-trials")},
        ("regrade", "Regrade saved trials with the judge"): {"CLAUDE_CODE_OAUTH_TOKEN": "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}"},
        ("regrade", "Regrade saved work in a fresh trial environment"): {
            name: "${{ secrets." + name + " }}" for name in ["CLAUDE_CODE_OAUTH_TOKEN", *rpc_names]},
    }
    for name in [*trial_names, "HARBOR_API_KEY"]:
        assert source.count("${{ secrets." + name + " }}") == 1


def test_ci_plan_holds_judge_errors_without_scheduling_agent_work(tmp_path):
    from ethevals.job_config import load_job
    from ethevals.jobs import plan
    from ethevals.publish import publish_logs
    from ethevals.trial_rows import recover_rows, write_rows

    config_path, task = job_config(tmp_path, "free"), task_folder(tmp_path)
    add_judge(task)
    config = load_job(config_path)
    config.agents["local"].name = "oracle"
    config.judge.model, config.judge.paid_by = "openai/gpt-5", "free"
    config_path.write_text(config.model_dump_json())
    item = plan([task], config, [], n_attempts=1)["missing"][0]
    folder = tmp_path / "old/jobs/saved/trial"
    recorded_trial(folder, task)
    private = tmp_path / "host-only.txt"
    private.write_text("OFFLINE-HOST-ONLY")
    (folder / "verifier/planted").symlink_to(private)
    (folder.parent / "board.json").write_text(json.dumps(item))
    previous = tmp_path / "previous.jsonl"
    rows = recover_rows(tmp_path / "old")
    write_rows(previous, rows)
    with pytest.raises(ValueError, match="publication check"):
        publish_logs(tmp_path / "release", "owner/repo", "17", "a" * 40, rows=rows)
    saved = tmp_path / "plan"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config_path, "--tasks", task,
                 "--budget", 1, "--n-attempts", 2, "--rows", previous, "--output", saved)
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads((saved / "plan.json").read_text())
    assert [row["trial"] for row in report["exhausted_errors"]] == [1]
    admitted = json.loads((saved / "trials.json").read_text())
    assert [[row["trial"] for row in entry["missing"]] for entry in admitted] == [[2]]
    assert sorted(path.name for path in saved.iterdir()) == [
        "config.json", "plan.json", "regrades.json", "rows.jsonl", "trials.json"]


def test_run_trial_executes_the_saved_retry_instead_of_planning_again(tmp_path, monkeypatch):
    import argparse
    from harbor.job import Job
    from ethevals.job_config import load_job
    from ethevals.jobs import plan
    from ethevals.trial_rows import write_rows
    ci = ci_script()

    config_path, task = job_config(tmp_path, "free"), task_folder(tmp_path)
    data = json.loads(config_path.read_text())
    data["agents"]["local"]["name"] = "oracle"
    config_path.write_text(json.dumps(data))
    item = plan([task], load_job(config_path), [], n_attempts=1)["missing"][0]
    rows = tmp_path / "previous.jsonl"
    write_rows(rows, [{**item, "schema_version": 8, "retry": 0, "status": "error"}])
    saved = tmp_path / "plan"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config_path,
                 "--tasks", task, "--budget", 1, "--n-attempts", 1,
                 "--rows", rows, "--output", saved)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads((saved / "trials.json").read_text())[0]["missing"][0]["retry"] == 1
    calls = []

    async def saved_result(job):
        calls.append(job.config.tasks[0].path)
        recorded_trial(job.job_dir / "trial", task)

    monkeypatch.setattr(Job, "run", saved_result)
    output = tmp_path / "out"
    assert ci.run_trial(argparse.Namespace(plan=saved, index=0, output=output)) == 0
    row = json.loads((output / "rows.jsonl").read_text())
    assert (row["trial"], row["retry"], row["status"]) == (1, 1, "passed")
    assert calls == [task.resolve()]


def test_ci_plan_defers_tasks_with_missing_compose_host_variable(tmp_path, monkeypatch):
    monkeypatch.delenv("ARCHIVE_RPC_URL", raising=False)
    config, task = job_config(tmp_path, "api_key"), task_folder(tmp_path)
    (task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    environment:\n      URL: ${ARCHIVE_RPC_URL:?Set ARCHIVE_RPC_URL}\n")
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", task, "--budget", 1, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads((output / "plan.json").read_text())
    assert (report["missing_trials"], report["worst_case_usd"], report["within_budget"]) == (0, 0, True)
    assert [(row["task_id"], row["trial"], row["missing_env"]) for row in report["deferred"]] == [
        ("concepts/question", 1, ["ARCHIVE_RPC_URL"]), ("concepts/question", 2, ["ARCHIVE_RPC_URL"])]
    assert "deferred trials because ARCHIVE_RPC_URL is unset" in result.stderr
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    assert emitted == {"api_matrix": '{"include":[]}', "api_trials": "0",
                       "claude_code_matrix": '{"include":[]}', "claude_code_trials": "0",
                       "codex_matrix": '{"include":[]}', "codex_trials": "0", "scheduled_trials": "0",
                       "regrade_matrix": '{"include":[]}', "scheduled_regrades": "0", "deferred_regrades": "0"}
    assert json.loads((output / "trials.json").read_text()) == []
    # The same task becomes eligible as soon as its declared input exists.
    monkeypatch.setenv("ARCHIVE_RPC_URL", "https://archive.example/offline")
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", task, "--budget", 12, "--rows", tmp_path / "none",
                 "--output", tmp_path / "available")
    assert result.returncode == 0, result.stdout + result.stderr
    available = json.loads((tmp_path / "available/plan.json").read_text())
    assert (available["missing_trials"], available["deferred"]) == (2, [])


def test_local_run_defers_unavailable_task_and_succeeds_without_harbor(tmp_path, monkeypatch):
    monkeypatch.delenv("ARCHIVE_RPC_URL", raising=False)
    task = task_folder(tmp_path)
    (task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    environment:\n      URL: ${ARCHIVE_RPC_URL:?Set ARCHIVE_RPC_URL}\n")
    result = in_process("-m", "ethevals.cli", "run", "--config", job_config(tmp_path),
                 "--tasks", task, "--budget", 0, "--rows", tmp_path / "none",
                 "--output", tmp_path / "out")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "deferred trials because ARCHIVE_RPC_URL is unset" in result.stderr
    assert not (tmp_path / "out/jobs").exists()


def test_zero_ci_budget_saves_plan_and_emits_no_jobs_even_for_a_subscription(tmp_path):
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    config = job_config(tmp_path)
    data = json.loads(config.read_text())
    data["agents"]["local"]["name"] = "codex"
    config.write_text(json.dumps(data))
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", task_folder(tmp_path), "--budget", 0, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    report = json.loads((output / "plan.json").read_text())
    assert (report["missing_trials"], report["worst_case_usd"]) == (2, 0)
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    assert emitted == {"api_matrix": '{"include":[]}', "api_trials": "0",
                       "claude_code_matrix": '{"include":[]}', "claude_code_trials": "0",
                       "codex_matrix": '{"include":[]}', "codex_trials": "0", "scheduled_trials": "0",
                       "regrade_matrix": '{"include":[]}', "scheduled_regrades": "0", "deferred_regrades": "0"}
    assert not (output / "jobs").exists()


def trial_jobs(emitted):
    """What results.yml does with the plan's outputs.

    For each trial CI job: the plan output its matrix reads, that matrix's rows, how many of them GitHub executes at once,
    and whether the CI job starts. Also the CI jobs publish waits for.
    """
    import yaml

    jobs = yaml.safe_load((ROOT / ".github/workflows/results.yml").read_text())["jobs"]

    def plan_output(job, key, pattern):
        # GitHub reads `if` with or without the ${{ }} around it.
        expression = re.fullmatch(r"(?:\$\{\{\s*)?(.*?)(?:\s*\}\})?", str(key))[1]
        match = re.fullmatch(pattern.replace("NAME", r"needs\.plan\.outputs\.(\w+)"), expression)
        assert match, f"{job}: this test cannot follow `{key}` to a plan output"
        forwarded = re.fullmatch(r"\$\{\{\s*steps\.plan\.outputs\.(\w+)\s*\}\}", jobs["plan"]["outputs"][match[1]])
        assert forwarded, f"plan: this test cannot follow its output {match[1]} to the plan step"
        return forwarded[1]

    trials = {}
    for name, job in jobs.items():
        if job["steps"] == jobs["api-trials"]["steps"]:
            matrix = plan_output(name, job["strategy"]["matrix"], r"fromJSON\(NAME\)")
            rows = json.loads(emitted[matrix])["include"]
            starts = emitted[plan_output(name, job["if"], "NAME != '0'")] != "0"
            trials[name] = (matrix, rows, min(len(rows), job["strategy"]["max-parallel"]), starts)
    return trials, jobs["publish"]["needs"]


# results.yml has one trial CI job for each subscription and one for API-paid trials. GitHub limits how many of a CI job's
# matrix rows execute at once, so a subscription's trials must all reach its own CI job. `at_once` pins the two limits the
# workflow must keep: a subscription executes at most 5 of its trials at once, and API-paid trials at most 18, which leaves
# 2 of GitHub Free's 20 CI machines.
@pytest.mark.parametrize(("agents", "trials", "jobs", "at_once"), [
    ({"kimi": None}, 2, {"api-trials": [("kimi", 1), ("kimi", 2)], "claude-code-trials": [], "codex-trials": []},
     {"api-trials": 2, "claude-code-trials": 0, "codex-trials": 0}),
    ({"sol": "codex"}, 2, {"api-trials": [], "claude-code-trials": [], "codex-trials": [("sol", 1), ("sol", 2)]},
     {"api-trials": 0, "claude-code-trials": 0, "codex-trials": 2}),
    ({"opus": "claude-code", "sol": "codex", "kimi": None}, 2,
     {"api-trials": [("kimi", 1), ("kimi", 2)], "claude-code-trials": [("opus", 1), ("opus", 2)], "codex-trials": [("sol", 1), ("sol", 2)]},
     {"api-trials": 2, "claude-code-trials": 2, "codex-trials": 2}),
    # Two models on one subscription share its limit: 6 trials wait for 5 spots.
    ({"sol": "codex", "astra": "codex"}, 3,
     {"api-trials": [], "claude-code-trials": [], "codex-trials": [("sol", 1), ("sol", 2), ("sol", 3), ("astra", 1), ("astra", 2), ("astra", 3)]},
     {"api-trials": 0, "claude-code-trials": 0, "codex-trials": 5}),
    # The plan used to defer a subscription's trials beyond 100 to a later CI run.
    ({"opus": "claude-code", "kimi": None}, 101,
     {"api-trials": [("kimi", trial) for trial in range(1, 102)], "claude-code-trials": [("opus", trial) for trial in range(1, 102)],
      "codex-trials": []},
     {"api-trials": 18, "claude-code-trials": 5, "codex-trials": 0}),
], ids=["only API-paid trials", "only subscription-paid trials", "two subscriptions", "two models on one subscription",
        "more than 100 trials on one subscription"])
def test_ci_plan_sends_each_subscriptions_trials_to_its_own_trial_job(tmp_path, agents, trials, jobs, at_once):
    config = job_config(tmp_path)
    data = json.loads(config.read_text())
    stand_in = data["agents"].pop("local")
    data["models"] = {key: {"name": f"local/{key}"} for key in agents}
    # An agent that names a subscription is paid by it. The others are API-paid.
    data["agents"] = {key: {**stand_in, "name": subscription or "api-agent", "model": key,
                            "paid_by": "plan" if subscription else "api_key"} for key, subscription in agents.items()}
    config.write_text(json.dumps(data))
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", task_folder(tmp_path), "--budget", 1000, "--n-attempts", trials,
                 "--rows", tmp_path / "none", "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    workflow_jobs, publish_needs = trial_jobs(emitted)
    # A trial matrix that no CI job reads would leave its trials planned and never executed.
    assert {key for key in emitted if key.endswith("_matrix")} == {key for key, _, _, _ in workflow_jobs.values()} | {"regrade_matrix"}
    assert {job: [(row["agent_key"], row["trial"]) for row in matrix] for job, (_, matrix, _, _) in workflow_jobs.items()} == jobs
    assert {job: limit for job, (_, _, limit, _) in workflow_jobs.items()} == at_once
    # A CI job with no trials must not start, since GitHub refuses an empty matrix.
    assert {job: starts for job, (_, _, _, starts) in workflow_jobs.items()} == {job: bool(rows) for job, rows in jobs.items()}
    assert set(publish_needs) >= set(jobs)
    planned = json.loads((output / "trials.json").read_text())
    assert emitted["scheduled_trials"] == str(len(planned)) == str(trials * len(agents))
    rows = [row for _, matrix, _, _ in workflow_jobs.values() for row in matrix]
    # Each row names the task, agent, mode and trial of the saved plan entry at its index. results.yml shows them in the CI job's name.
    shown = ("task_id", "agent_key", "mode", "trial")
    assert all({key: row[key] for key in shown} == {key: planned[row["index"]]["missing"][0][key] for key in shown} for row in rows)
    assert {(row["task_id"], row["mode"]) for row in rows} == {("concepts/question", "internet")}
    assert sorted(row["index"] for row in rows) == list(range(len(planned)))
    assert all(not Path(row["task_path"]).is_absolute() for report in planned for row in report["missing"])


def test_ci_plan_stops_when_a_subscription_has_no_trial_job(tmp_path):
    # The stand-in config's agent is paid by a subscription named nop, which has no trial CI job in results.yml.
    # The plan stops even when it would admit none of that subscription's trials, here because the budget is zero.
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", job_config(tmp_path),
                 "--tasks", task_folder(tmp_path), "--budget", 0, "--rows", tmp_path / "none",
                 "--output", tmp_path / "plan", "--github-output", github_output)
    assert result.returncode == 2
    assert "ci: SUBSCRIPTION_JOBS does not name the nop subscription" in result.stderr
    assert not github_output.exists()


def test_every_trial_of_the_board_config_has_a_trial_job(tmp_path):
    # A subscription added to the board's config without a trial CI job would stop the plan of every CI run on main.
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", ROOT / "runner/ethevals/job.yaml",
                 "--tasks", task_folder(tmp_path), "--budget", 10000, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    jobs, _ = trial_jobs(emitted)
    planned = json.loads((output / "trials.json").read_text())
    assert planned and sorted(row["index"] for _, matrix, _, _ in jobs.values() for row in matrix) == list(range(len(planned)))


def test_ci_plan_runs_each_models_vanilla_trials_in_one_job(tmp_path):
    config = job_config(tmp_path, "api_key")
    data = json.loads(config.read_text())
    data["modes"] = ["internet", "vanilla"]
    data["agents"]["bare"] = {"name": "ethevals.vanilla:VanillaAgent", "version": "0.1.0", "model": "local",
                              "modes": ["vanilla"], "paid_by": "api_key", "cost_limit_usd": 2}
    config.write_text(json.dumps(data))
    task = task_folder(tmp_path)
    toml = task / "task.toml"
    toml.write_text(toml.read_text().replace('modes = ["internet"]', 'modes = ["vanilla", "internet"]'))
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config, "--tasks", task,
                 "--modes", "internet", "vanilla", "--budget", 100, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    matrix = json.loads(emitted["api_matrix"])["include"]
    assert [(row["agent_key"], row["mode"], row["trial"]) for row in matrix] == [
        ("local", "internet", 1), ("local", "internet", 2), ("bare", "vanilla", "all")]
    trials = json.loads((output / "trials.json").read_text())
    assert [(row["agent_key"], row["trial"]) for row in trials[2]["missing"]] == [("bare", 1), ("bare", 2)]
    assert (trials[2]["missing_trials"], len(trials[2]["selected"])) == (2, 2)
    assert "Deferred" not in result.stderr


def test_ci_refuses_an_insufficient_positive_budget(tmp_path):
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = cli(ROOT / "scripts/ci.py", "plan-trials", "--config", job_config(tmp_path, "api_key"),
                 "--tasks", task_folder(tmp_path), "--budget", 1, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 1
    report = json.loads((output / "plan.json").read_text())
    assert (report["worst_case_usd"], report["within_budget"]) == (12, False)
    assert json.loads((output / "trials.json").read_text()) == []


@pytest.mark.docker
@pytest.mark.parametrize("retry", [False, True])
def test_ci_oracle_trial_survives_artifact_download_and_publishes_locally(tmp_path, monkeypatch, retry):
    private = tmp_path / "private"
    private.mkdir()
    monkeypatch.setenv("TMPDIR", str(private))
    monkeypatch.setenv("CODEX_AUTH_JSON", '{"auth_mode":"chatgpt","tokens":{"access_token":"offline-private-plan-token"}}')
    config = job_config(tmp_path, "free")
    data = json.loads(config.read_text())
    data["agents"]["local"]["name"] = "oracle"
    config.write_text(json.dumps(data))
    plan = tmp_path / "plan"
    previous = tmp_path / "previous.jsonl"
    if retry:
        from ethevals.job_config import load_job
        from ethevals.jobs import plan as plan_job
        from ethevals.trial_rows import write_rows
        item = plan_job([ROOT / "runner/tests/fixtures/harbor/concepts/question"], load_job(config), [], n_attempts=1)["missing"][0]
        write_rows(previous, [{**item, "schema_version": 8, "retry": 0, "status": "error"}])
    result = cli(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", ROOT / "runner/tests/fixtures/harbor/concepts/question",
                 "--budget", 1, "--n-attempts", 1, "--rows", previous, "--output", plan)
    assert result.returncode == 0, result.stdout + result.stderr
    output = tmp_path / "original"
    ran = cli(ROOT / "scripts/ci.py", "run-trial", "--plan", plan, "--index", 0, "--output", output)
    assert ran.returncode == 0, ran.stdout + ran.stderr
    row = json.loads((output / "rows.jsonl").read_text())
    assert (row["trial"], row["retry"], row["status"], row["paid_by"]) == (1, 1 if retry else 0, "passed", "free")
    assert list(private.glob("ethevals-auth-*")) == []
    assert all(b"offline-private-plan-token" not in file.read_bytes()
               for file in output.rglob("*") if file.is_file())
    artifact = tmp_path / "download/trial-run-12-1-0"
    shutil.copytree(output / "public", artifact)
    shutil.rmtree(output)
    # Recovery must read the downloaded files, not stale paths or aggregate rows.
    (artifact / "rows.jsonl").unlink()
    published = cli(ROOT / "scripts/ci.py", "publish-results", "--output", artifact.parent,
                    "--repo", "owner/repo", "--run-id", "12", "--commit", "b" * 40)
    assert published.returncode == 0, published.stdout + published.stderr
    combined = artifact.parent / "combined"
    report = json.loads((combined / "release.json").read_text())
    row = json.loads((combined / "rows.jsonl").read_text())
    assert row["status"] == "passed"
    assert row["checks"] == {"unit": {"passed": True, "reason": "The final reply matches."}}
    assert row["trajectory_url"].startswith("https://github.com/owner/repo/releases/download/results-12/trajectory-")
    trajectory = next(asset for asset in report["assets"] if asset["name"].endswith(".json"))
    assert json.loads(Path(trajectory["source"]).read_text())["steps"][-1]["message"] == "metre"
    verifier = next(asset for asset in report["assets"] if asset["name"].endswith(".tar.gz"))
    with tarfile.open(verifier["source"]) as archive:
        assert json.load(archive.extractfile("reward.json")) == row["rewards"]
        assert "reward-details.json" in archive.getnames()
    assert not (combined / "published").exists()
