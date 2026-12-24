import json
from pathlib import Path
import re
import shutil
import tarfile

import pytest

from support import add_judge, ci_script, cli, in_process, job_config, question_and_vault, recorded_trial, task_folder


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
    named = re.fullmatch(r"\$\{\{\s*needs\.plan\.outputs\.(\w+)\s*\}\}", download["with"]["name"])
    assert named, "A trial CI job must download the artifact that an output of the plan CI job names"
    matrix_context = {"github.run_id": "40826749924", "github.run_attempt": str(matrix_attempt),
                      f"needs.plan.outputs.{named[1]}": expand(jobs["plan"]["outputs"][named[1]], plan_context)}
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
    config.agents["local"].harness = "oracle"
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
    data["agents"]["local"]["harness"] = "oracle"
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
        ("question", 1, ["ARCHIVE_RPC_URL"]), ("question", 2, ["ARCHIVE_RPC_URL"])]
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
    data["agents"]["local"]["harness"] = "codex"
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
    data["agents"] = {key: {**stand_in, "harness": subscription or "api-agent", "model": key,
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
    assert {(row["task_id"], row["mode"]) for row in rows} == {("question", "agent")}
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


def test_ci_plan_runs_each_models_model_only_trials_in_one_job(tmp_path):
    config = job_config(tmp_path, "api_key")
    data = json.loads(config.read_text())
    data["modes"] = ["agent", "model-only"]
    data["agents"]["bare"] = {"import_path": "ethevals.model_only:ModelOnlyAgent", "version": "0.1.0", "model": "local",
                              "modes": ["model-only"], "paid_by": "api_key", "cost_limit_usd": 2}
    config.write_text(json.dumps(data))
    task = task_folder(tmp_path, pillar="knowledge")
    output, github_output = tmp_path / "plan", tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config, "--tasks", task,
                 "--modes", "agent", "model-only", "--budget", 100, "--rows", tmp_path / "none",
                 "--output", output, "--github-output", github_output)
    assert result.returncode == 0, result.stdout + result.stderr
    emitted = dict(line.split("=", 1) for line in github_output.read_text().splitlines())
    matrix = json.loads(emitted["api_matrix"])["include"]
    assert [(row["agent_key"], row["mode"], row["trial"]) for row in matrix] == [
        ("local", "agent", 1), ("local", "agent", 2), ("bare", "model-only", "all")]
    trials = json.loads((output / "trials.json").read_text())
    assert [(row["agent_key"], row["trial"]) for row in trials[2]["missing"]] == [("bare", 1), ("bare", 2)]
    assert (trials[2]["missing_trials"], len(trials[2]["selected"])) == (2, 2)
    assert "Deferred" not in result.stderr


def workflow_plan(tmp_path, inputs):
    """Run the plan step of results.yml with a manual CI run's inputs, or with none as a push to main has.

    Expressions are filled in as GitHub does it, in the script too, before Bash reads anything.
    Bash runs the step's own script, with a stand-in for uv that keeps the arguments. The planner then gets those
    arguments with this test's tasks and job config. Returns the planner's result and its report.
    """
    import os
    import subprocess
    import yaml

    jobs = yaml.safe_load((ROOT / ".github/workflows/results.yml").read_text())["jobs"]
    step = next(step for step in jobs["plan"]["steps"] if step.get("id") == "plan")

    def value(expression):
        # GitHub's `a || b` gives the first value that is not empty. Only inputs and literals have values here.
        for term in expression.split("||"):
            term = term.strip()
            found = inputs.get(term.removeprefix("inputs."), "") if term.startswith("inputs.") else term[1:-1] if term[0] == "'" else ""
            if found:
                return found
        return ""

    def expand(text):
        return re.sub(r"\$\{\{(.*?)\}\}", lambda match: value(match[1]), text)

    environment = {name: expand(text) for name, text in step["env"].items()}
    stand_in, seen, scratch = tmp_path / "bin/uv", tmp_path / "arguments", tmp_path / "scratch"
    stand_in.parent.mkdir()
    scratch.mkdir()
    stand_in.write_text(f"#!/bin/sh\nprintf '%s\\0' \"$@\" > '{seen}'\n")
    stand_in.chmod(0o755)
    subprocess.run(["bash", "-e", "-c", expand(step["run"])], check=True, cwd=scratch, capture_output=True, env={
        **environment, "PATH": f"{stand_in.parent}{os.pathsep}{os.environ['PATH']}", "GIT_DIR": str(ROOT / ".git"),
        "GITHUB_OUTPUT": str(tmp_path / "step-output")})
    assert list(scratch.iterdir()) == [], "An input ran as a command"
    arguments = seen.read_text().split("\0")[:-1]
    assert arguments[:3] == ["run", "python", "scripts/ci.py"]
    arguments = [argument for argument in arguments[3:] if argument != "--restore-results"]
    output = tmp_path / "plan"
    arguments[arguments.index("--output") + 1] = output

    config = job_config(tmp_path, "api_key")
    data = json.loads(config.read_text())
    data["modes"] = ["model-only", "agent", "skills"]
    data["models"]["second"] = {"name": "second/model"}
    data["agents"]["local"]["modes"] = ["agent", "skills"]
    data["agents"]["second"] = {**data["agents"]["local"], "model": "second"}
    data["agents"]["bare"] = {**data["agents"]["local"], "import_path": "ethevals.model_only:ModelOnlyAgent", "modes": ["model-only"]}
    config.write_text(json.dumps(data))
    result = in_process(ROOT / "scripts/ci.py", *arguments, "--config", config, "--rows", tmp_path / "none",
                        "--tasks", *question_and_vault(tmp_path))
    report = json.loads((output / "plan.json").read_text()) if (output / "plan.json").exists() else None
    return result, report


# Two tasks, two agents and one Model only entry, at two trials each. Only a CI run started by hand can name skills.
EVERY_AGENT_AND_MODEL_ONLY_TRIAL = {
    (task, model, mode, trial) for trial in (1, 2) for task, model, mode in [
        ("question", "local/model", "agent"), ("question", "second/model", "agent"), ("question", "local/model", "model-only"),
        ("vault", "local/model", "agent"), ("vault", "second/model", "agent")]}


@pytest.mark.parametrize(("inputs", "trials"), [
    ({}, EVERY_AGENT_AND_MODEL_ONLY_TRIAL),
    ({"budget": "500", "modes": " "}, EVERY_AGENT_AND_MODEL_ONLY_TRIAL),
    ({"budget": "500", "modes": "agent, model-only skills", "models": "local", "pillars": "knowledge", "n_attempts": "1"},
     {("question", "local/model", mode, 1) for mode in ("agent", "model-only", "skills")}),
], ids=["push to main", "started by hand with a blank filter", "every filter"])
def test_a_ci_run_plans_skills_only_when_started_by_hand_with_that_filter(tmp_path, inputs, trials):
    result, report = workflow_plan(tmp_path, inputs)
    # A push has the repository's budget variable, which is unset here, so its plan is saved and not admitted.
    assert result.returncode == 0, result.stdout + result.stderr
    assert {(row["task_id"], row["model"], row["mode"], row["trial"]) for row in report["missing"]} == trials


HOSTILE = "$(touch planted) `touch planted`"


@pytest.mark.parametrize(("inputs", "message"), [
    (dict.fromkeys(["budget", "modes", "models", "pillars", "n_attempts"], HOSTILE), "$(touch is not a name"),
    ({"modes": "skills --budget 99999"}, "--budget is not a name"),
    ({"models": ","}, "The models filter has no names in ','"),
    ({"n_attempts": "0"}, "The n-attempts filter takes one positive whole number, not '0'"),
    ({"n_attempts": "1 2"}, "The n-attempts filter takes one positive whole number, not '1 2'"),
], ids=["shell commands", "another option", "only a comma", "zero trials", "two numbers"])
def test_a_ci_run_refuses_a_malformed_filter(tmp_path, inputs, message):
    result, report = workflow_plan(tmp_path, {"budget": "500", **inputs})
    assert (result.returncode, report) == (2, None)
    assert message in result.stderr


def test_ci_plan_refuses_a_filter_without_an_equals_sign(tmp_path):
    # The workflow always writes the equals sign, so only a command typed by hand can leave it out.
    result = in_process(ROOT / "scripts/ci.py", "plan-trials", "--output", tmp_path / "plan", "--filter", "models")
    assert result.returncode == 2
    assert "--filter takes NAME=VALUE" in result.stderr
    assert not (tmp_path / "plan").exists()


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
    data["agents"]["local"]["harness"] = "oracle"
    config.write_text(json.dumps(data))
    plan = tmp_path / "plan"
    previous = tmp_path / "previous.jsonl"
    if retry:
        from ethevals.job_config import load_job
        from ethevals.jobs import plan as plan_job
        from ethevals.trial_rows import write_rows
        item = plan_job([ROOT / "runner/tests/fixtures/harbor/question"], load_job(config), [], n_attempts=1)["missing"][0]
        write_rows(previous, [{**item, "schema_version": 8, "retry": 0, "status": "error"}])
    result = cli(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                 "--tasks", ROOT / "runner/tests/fixtures/harbor/question",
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


def init_trial_repo(tmp_path, *, config_path=None):
    """Create a local git repo with one task committed at main and origin/main."""
    ci = ci_script()
    repo = tmp_path / "repo"
    repo.mkdir(parents=True)
    task = task_folder(repo)
    if config_path is not None:
        target = repo / "runner/ethevals/job.yaml"
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(config_path, target)
    ci.command("git", "init", "-q", "-b", "main", cwd=repo)
    ci.command("git", "config", "user.name", "Test", cwd=repo)
    ci.command("git", "config", "user.email", "test@example.org", cwd=repo)
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", "Initial", cwd=repo)
    planned = ci.command("git", "rev-parse", "HEAD", cwd=repo, capture_output=True).stdout.strip()
    ci.command("git", "update-ref", "refs/remotes/origin/main", planned, cwd=repo)
    return repo, task, planned


def commit_rows_on_ref(repo, ref, rows, *, base="HEAD", raw_text=None):
    """Commit results/rows.jsonl on a branch ref and return the working tree to base."""
    from ethevals.trial_rows import write_rows
    ci = ci_script()
    ci.command("git", "checkout", "-q", "--detach", base, cwd=repo)
    rows_file = repo / "results/rows.jsonl"
    if raw_text is not None:
        rows_file.parent.mkdir(parents=True, exist_ok=True)
        rows_file.write_text(raw_text)
    else:
        write_rows(rows_file, rows)
    ci.command("git", "add", "results/rows.jsonl", cwd=repo)
    # A clone has no author of its own, and a CI machine has no global one.
    ci.command("git", "-c", "user.name=Test", "-c", "user.email=test@example.org",
               "commit", "-q", "-m", f"Record rows on {ref}", cwd=repo)
    commit = ci.command("git", "rev-parse", "HEAD", cwd=repo, capture_output=True).stdout.strip()
    ci.command("git", "update-ref", ref, commit, cwd=repo)
    ci.command("git", "checkout", "-q", "--detach", base, cwd=repo)
    return commit


def test_workflow_checks_recorded_results_before_images_and_trials():
    """Each trial and regrade CI job checks recorded results before images, Harbor, or uploads."""
    import yaml

    jobs = yaml.safe_load((ROOT / ".github/workflows/results.yml").read_text())["jobs"]
    for name in ("api-trials", "claude-code-trials", "codex-trials", "regrade"):
        steps = jobs[name]["steps"]
        check_index = next(i for i, step in enumerate(steps) if "filter-trial" in step.get("run", ""))
        check_step = steps[check_index]
        assert "--fetch" in check_step["run"]
        gate = f"steps.{check_step['id']}.outputs.run == 'true'"
        images_index = next(i for i, step in enumerate(steps) if "scripts/ci.py images" in step.get("run", ""))
        assert check_index < images_index
        assert gate in str(steps[images_index].get("if", ""))
        run_indices = [i for i, step in enumerate(steps) if "scripts/ci.py run-trial" in step.get("run", "")]
        assert run_indices and all(images_index < i and gate in str(steps[i].get("if", "")) for i in run_indices)
        upload = next(step for step in steps if step.get("uses", "").startswith("actions/upload-artifact@"))
        assert gate in str(upload.get("if", ""))


@pytest.mark.parametrize(("plan_gen", "plan_retry", "recorded_spec", "ref", "expect_run", "expect_line"), [
    # First attempt with no recorded row executes normally.
    (0, 0, None, None, True, ""),
    # First attempt of a planned retry executes when only the earlier retry errored.
    (0, 1, {"status": "error", "error_kind": "AgentTimeoutError", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/main", True, ""),
    # A redo at a higher checks generation executes even though an older pass exists.
    (1, 0, {"status": "passed", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/main", True, ""),
    # The planner ignores a row of an older schema, so the check does too.
    (0, 0, {"status": "passed", "checks_generation": 0, "retry": 0, "schema_version": 7},
     "refs/remotes/origin/main", True, ""),
    # A recorded pass on ci/results (not yet merged to main) skips the trial.
    (0, 0, {"status": "passed", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/ci/results", False,
     "Skipping question, local/model, agent, trial 1: already has a recorded passed result (checks generation 0, retry 0)."),
    # A recorded fail at a lower retry in the same checks generation still skips the trial.
    (0, 1, {"status": "failed", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/main", False,
     "Skipping question, local/model, agent, trial 1: already has a recorded failed result (checks generation 0, retry 0)."),
    # A recorded pass at a higher checks generation skips the trial as a newer result.
    (0, 0, {"status": "passed", "checks_generation": 1, "retry": 0},
     "refs/remotes/origin/main", False,
     "Skipping question, local/model, agent, trial 1: newer passed result recorded (checks generation 1, retry 0; plan is 0, 0)."),
    # Even a rerunnable error at a higher retry skips an older plan entry.
    (0, 0, {"status": "error", "error_kind": "AgentAuthenticationError", "checks_generation": 0, "retry": 1},
     "refs/remotes/origin/ci/results", False,
     "Skipping question, local/model, agent, trial 1: newer error row recorded (checks generation 0, retry 1; plan is 0, 0)."),
    # An error of a kind where the trial never did its work executes again at the same (checks_generation, retry).
    (0, 0, {"status": "error", "error_kind": "AgentAuthenticationError", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/ci/results", True,
     "Executing question, local/model, agent, trial 1 again: recorded error (AgentAuthenticationError) allows a re-run."),
    # Any other recorded error stays as recorded.
    (0, 0, {"status": "error", "error_kind": "AgentTimeoutError", "checks_generation": 0, "retry": 0},
     "refs/remotes/origin/ci/results", False,
     "Skipping question, local/model, agent, trial 1: recorded error (AgentTimeoutError) stays (checks generation 0, retry 0)."),
], ids=["first-attempt", "retry-first-attempt", "redo-newer-gen", "older-schema-pass", "passed-on-ci-results",
        "failed-lower-retry",
        "newer-passed-gen", "newer-error-retry", "rerun-auth", "stay-timeout"])
def test_filter_trial_skips_recorded_results_and_non_recoverable_errors(
        tmp_path, monkeypatch, plan_gen, plan_retry, recorded_spec, ref, expect_run, expect_line):
    from harbor.job import Job

    config = job_config(tmp_path, "free")
    repo, task, planned = init_trial_repo(tmp_path)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                             "--tasks", task, "--budget", 1, "--n-attempts", 1,
                             "--rows", tmp_path / "none", "--output", saved, cwd=repo)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    trials = json.loads((saved / "trials.json").read_text())
    trials[0]["missing"][0]["checks_generation"] = plan_gen
    trials[0]["missing"][0]["retry"] = plan_retry
    (saved / "trials.json").write_text(json.dumps(trials, indent=2) + "\n")
    item = trials[0]["missing"][0]
    if recorded_spec is not None:
        commit_rows_on_ref(repo, ref, [{**item, "schema_version": 8, **recorded_spec}], base=planned)
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--github-output", github_output, cwd=repo)
    assert result.returncode == 0, result.stdout + result.stderr
    assert github_output.read_text().strip() == f"run={'true' if expect_run else 'false'}"
    if expect_line:
        assert expect_line in result.stdout.splitlines()
    filtered = json.loads((saved / "trials.json").read_text())[0]
    assert filtered["missing_trials"] == (1 if expect_run else 0)
    assert len(filtered["selected"]) == (1 if expect_run else 0)
    if not expect_run:
        assert "Nothing left to execute." in result.stdout.splitlines()
        async def fail_if_called(job):
            raise AssertionError("Harbor must not start for a skipped trial")
        monkeypatch.setattr(Job, "run", fail_if_called)
        ran = in_process(ROOT / "scripts/ci.py", "run-trial", "--plan", saved, "--index", 0,
                         "--output", tmp_path / "out", cwd=repo)
        assert ran.returncode == 0


def test_filter_trial_keeps_only_unrecorded_trials_in_a_model_only_batch(tmp_path, monkeypatch):
    """A Model only batch executes only its trials that still need executing, even if a skipped task changed on main."""
    from harbor.job import Job

    ci = ci_script()
    config = job_config(tmp_path, "api_key")
    data = json.loads(config.read_text())
    data["modes"] = ["model-only"]
    data["agents"] = {"bare": {"harness": "oracle", "version": "1.0.0", "model": "local",
                               "modes": ["model-only"], "paid_by": "api_key", "cost_limit_usd": 2}}
    config.write_text(json.dumps(data))
    repo = tmp_path / "repo"
    repo.mkdir(parents=True)
    tasks = []
    for name in ("alpha", "beta", "gamma"):
        task = repo / "tasks" / name
        shutil.copytree(task_folder(tmp_path / name, pillar="knowledge"), task)
        toml = task / "task.toml"
        toml.write_text(toml.read_text().replace("buidlguidl/question", f"buidlguidl/{name}"))
        tasks.append(task)
    ci.command("git", "init", "-q", "-b", "main", cwd=repo)
    ci.command("git", "config", "user.name", "Test", cwd=repo)
    ci.command("git", "config", "user.email", "test@example.org", cwd=repo)
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", "Initial", cwd=repo)
    planned = ci.command("git", "rev-parse", "HEAD", cwd=repo, capture_output=True).stdout.strip()
    ci.command("git", "update-ref", "refs/remotes/origin/main", planned, cwd=repo)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                             "--tasks", *tasks, "--modes", "model-only", "--budget", 100, "--n-attempts", 1,
                             "--rows", tmp_path / "none", "--output", saved, cwd=repo)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    batch = json.loads((saved / "trials.json").read_text())[0]["missing"]
    assert [item["task_id"] for item in batch] == ["alpha", "beta", "gamma"]
    # alpha already passed (and later changed on main), beta timed out (stays), gamma crashed (re-runs).
    commit_rows_on_ref(repo, "refs/remotes/origin/ci/results", [
        {**batch[0], "task_id": "concepts/alpha", "schema_version": 8, "status": "passed", "retry": 0},
        {**batch[1], "schema_version": 8, "status": "error", "error_kind": "AgentTimeoutError", "retry": 0},
        {**batch[2], "schema_version": 8, "status": "error", "error_kind": "NonZeroAgentExitCodeError", "retry": 0},
    ], base=planned)
    ci.command("git", "checkout", "-q", "main", cwd=repo)
    (tasks[0] / "instruction.md").write_text("Changed alpha on main.\n")
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", "Edit alpha on main", cwd=repo)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD", cwd=repo)
    ci.command("git", "checkout", "-q", "--detach", planned, cwd=repo)
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--github-output", github_output, cwd=repo)
    assert result.returncode == 0, result.stdout + result.stderr
    assert github_output.read_text().strip() == "run=true"
    filtered = json.loads((saved / "trials.json").read_text())[0]
    assert [item["task_id"] for item in filtered["missing"]] == ["gamma"]
    assert (filtered["missing_trials"], len(filtered["selected"]), filtered["worst_case_usd"]) == (1, 1, 4.0)
    calls = []

    async def record_call(job):
        calls.append(job.config.tasks[0].path)
        recorded_trial(job.job_dir / "trial", tasks[2])

    monkeypatch.setattr(Job, "run", record_call)
    ran = in_process(ROOT / "scripts/ci.py", "run-trial", "--plan", saved, "--index", 0,
                     "--output", tmp_path / "out", cwd=repo)
    assert ran.returncode == 0, ran.stdout + ran.stderr
    assert calls == [tasks[2].resolve()]


@pytest.mark.parametrize(("changed_file", "expect_code", "expect_run", "expect_stderr"), [
    ("tasks/question/instruction.md", 1, "false",
     "Stopped question, local/model, agent, trial 1: the task changed on main since this plan. Start a new CI run on main."),
    ("notes.md", 0, "true", ""),
], ids=["task-changed", "another-file-changed"])
def test_filter_trial_stops_when_the_task_changed_on_main(tmp_path, changed_file, expect_code, expect_run, expect_stderr):
    """A trial whose task folder changed on main since the plan fails its CI job; a change elsewhere does not."""
    ci = ci_script()
    config = job_config(tmp_path, "free")
    repo, task, planned = init_trial_repo(tmp_path)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                             "--tasks", task, "--budget", 1, "--n-attempts", 1,
                             "--rows", tmp_path / "none", "--output", saved, cwd=repo)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    ci.command("git", "checkout", "-q", "main", cwd=repo)
    (repo / changed_file).write_text("Changed on main.\n")
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", f"Change {changed_file} on main", cwd=repo)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD", cwd=repo)
    ci.command("git", "checkout", "-q", "--detach", planned, cwd=repo)
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--github-output", github_output, cwd=repo)
    assert result.returncode == expect_code, result.stdout + result.stderr
    assert github_output.read_text().strip() == f"run={expect_run}"
    if expect_stderr:
        assert expect_stderr in result.stderr.splitlines()


@pytest.mark.parametrize(("how", "expect_gen", "expect_retry"), [
    ("retry", 0, 1),
    ("checks-changed", 1, 0),
    ("redo", 1, 0),
], ids=["retry-after-an-error", "rerun-after-a-checks-change", "redo-list"])
def test_filter_trial_keeps_what_the_planner_schedules_from_a_recorded_row(tmp_path, how, expect_gen, expect_retry):
    """On a first attempt the check sees the same recorded row the planner did, and keeps the trial it scheduled."""
    ci = ci_script()
    config = job_config(tmp_path, "free")
    repo, task, _ = init_trial_repo(tmp_path)
    first = tmp_path / "first"
    assert in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config, "--tasks", task, "--budget", 1,
                      "--n-attempts", 1, "--rows", tmp_path / "none", "--output", first, cwd=repo).returncode == 0
    item = json.loads((first / "trials.json").read_text())[0]["missing"][0]
    outcome = {"status": "error", "error_kind": "ApiOverloadedError"} if how == "retry" else {"status": "passed"}
    row = {**item, "schema_version": 8, "retry": 0, "checks_generation": 0,
           "completed_at": "2026-12-01T00:00:00+00:00", **outcome}
    if how == "checks-changed":
        (task / "tests/test.sh").write_text("#!/bin/sh\n# changed checks\nexit 0\n")
        ci.command("git", "add", ".", cwd=repo)
        ci.command("git", "commit", "-q", "-m", "Change the checks", cwd=repo)
    redo = tmp_path / "redo.json"
    redo.write_text(json.dumps([{**{key: row[key] for key in ("task_id", "harness", "model", "effort", "mode", "trial",
                                                               "completed_at")}, "reason": "Asked for again."}]
                               if how == "redo" else []))
    planned = ci.command("git", "rev-parse", "HEAD", cwd=repo, capture_output=True).stdout.strip()
    commit_rows_on_ref(repo, "refs/remotes/origin/main", [row], base=planned)
    previous = tmp_path / "previous.jsonl"
    from ethevals.trial_rows import write_rows
    write_rows(previous, [row])
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config, "--tasks", task, "--budget", 1,
                             "--n-attempts", 1, "--rows", previous, "--redo", redo, "--output", saved, cwd=repo)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    scheduled, = json.loads((saved / "trials.json").read_text())[0]["missing"]
    assert (scheduled["checks_generation"], scheduled["retry"]) == (expect_gen, expect_retry)
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--github-output", github_output, cwd=repo)
    assert result.returncode == 0, result.stdout + result.stderr
    assert github_output.read_text().strip() == "run=true"
    assert json.loads((saved / "trials.json").read_text())[0]["missing"] == [scheduled]


def test_filter_trial_fetches_origin_and_fails_closed_when_results_are_unreadable(tmp_path):
    """--fetch reads fresh origin/main and origin/ci/results (including via subprocess) and stops on any read failure."""
    from ethevals.trial_rows import write_rows
    ci = ci_script()
    config = job_config(tmp_path, "free")
    origin = tmp_path / "origin.git"
    ci.command("git", "init", "-q", "--bare", "-b", "main", origin)
    seed, task, _ = init_trial_repo(tmp_path / "seed")
    # A second commit, so a clone of depth one is shallow, like the checkout of a trial CI job.
    ci.command("git", "commit", "-q", "--allow-empty", "-m", "Second", cwd=seed)
    planned = ci.command("git", "rev-parse", "HEAD", cwd=seed, capture_output=True).stdout.strip()
    ci.command("git", "remote", "add", "origin", origin, cwd=seed)
    ci.command("git", "push", "-q", "origin", "main", cwd=seed)
    clone = tmp_path / "clone"
    ci.command("git", "clone", "-q", "--depth=1", f"file://{origin}", clone)
    assert ci.command("git", "rev-parse", "--is-shallow-repository", cwd=clone, capture_output=True).stdout.strip() == "true"
    ci.command("git", "checkout", "-q", "--detach", planned, cwd=clone)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                             "--tasks", clone / "tasks/question", "--budget", 1, "--n-attempts", 1,
                             "--rows", tmp_path / "none", "--output", saved, cwd=clone)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    item = json.loads((saved / "trials.json").read_text())[0]["missing"][0]
    # Case 1: origin has no ci/results branch yet -> fetch succeeds and keeps the trial.
    github_output = tmp_path / "out-no-results-branch"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--fetch", "--github-output", github_output, cwd=clone)
    assert result.returncode == 0, result.stdout + result.stderr
    assert github_output.read_text().strip() == "run=true"
    # Case 2 (subprocess CLI proof): a recorded pass pushed to origin/ci/results after checkout is fetched and skipped.
    ci.command("git", "checkout", "-q", "-b", "ci/results", cwd=seed)
    write_rows(seed / "results/rows.jsonl", [{**item, "schema_version": 8, "status": "passed", "retry": 0}])
    ci.command("git", "add", "results/rows.jsonl", cwd=seed)
    ci.command("git", "commit", "-q", "-m", "Record pass", cwd=seed)
    ci.command("git", "push", "-q", "origin", "ci/results", cwd=seed)
    github_output = tmp_path / "out-fetched-pass"
    sub = cli(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
              "--fetch", "--github-output", github_output, cwd=clone)
    assert sub.returncode == 0, sub.stdout + sub.stderr
    assert github_output.read_text().strip() == "run=false"
    assert "already has a recorded passed result" in sub.stdout
    # Reset saved plan for failure cases below.
    saved2 = tmp_path / "plan2"
    in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
               "--tasks", clone / "tasks/question", "--budget", 1, "--n-attempts", 1,
               "--rows", tmp_path / "none", "--output", saved2, cwd=clone)
    # A ci/results branch deleted on origin no longer counts, so its pass skips nothing.
    ci.command("git", "push", "-q", "origin", "--delete", "ci/results", cwd=seed)
    github_output = tmp_path / "out-deleted-branch"
    deleted = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved2, "--index", 0,
                         "--fetch", "--github-output", github_output, cwd=clone)
    assert deleted.returncode == 0, deleted.stdout + deleted.stderr
    assert github_output.read_text().strip() == "run=true"
    # Case 3: corrupt JSON in results/rows.jsonl fails closed before running anything.
    commit_rows_on_ref(clone, "refs/remotes/origin/ci/results", [], base=planned, raw_text="{not json\n")
    bad_json = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved2, "--index", 0, cwd=clone)
    assert bad_json.returncode == 2
    assert "ci: Cannot read recorded results from refs/remotes/origin/ci/results:results/rows.jsonl:" in bad_json.stderr
    # Case 4: missing origin/main ref fails closed.
    ci.command("git", "update-ref", "-d", "refs/remotes/origin/main", cwd=clone)
    missing_ref = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved2, "--index", 0, cwd=clone)
    assert missing_ref.returncode == 2
    assert "ci: Cannot read recorded results: refs/remotes/origin/main is unavailable." in missing_ref.stderr
    # Case 5: unreachable origin fails --fetch closed.
    ci.command("git", "remote", "set-url", "origin", str(tmp_path / "does-not-exist.git"), cwd=clone)
    bad_fetch = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved2, "--index", 0,
                           "--fetch", cwd=clone)
    assert bad_fetch.returncode == 2
    assert "ci: Cannot fetch recorded results from origin:" in bad_fetch.stderr


def test_filter_trial_fetch_keeps_the_history_of_a_full_clone(tmp_path):
    """--fetch in a maintainer's full clone reads the new results and leaves the clone's history whole."""
    ci = ci_script()
    config = job_config(tmp_path, "free")
    origin = tmp_path / "origin.git"
    ci.command("git", "init", "-q", "--bare", "-b", "main", origin)
    seed, task, planned = init_trial_repo(tmp_path / "seed")
    ci.command("git", "remote", "add", "origin", origin, cwd=seed)
    ci.command("git", "push", "-q", "origin", "main", cwd=seed)
    clone = tmp_path / "clone"
    ci.command("git", "clone", "-q", origin, clone)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config,
                             "--tasks", clone / "tasks/question", "--budget", 1, "--n-attempts", 1,
                             "--rows", tmp_path / "none", "--output", saved, cwd=clone)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    # main moves on origin after the clone, in a file no trial reads.
    (seed / "notes.txt").write_text("A later commit.\n")
    ci.command("git", "add", "notes.txt", cwd=seed)
    ci.command("git", "commit", "-q", "-m", "Add notes", cwd=seed)
    ci.command("git", "push", "-q", "origin", "main", cwd=seed)
    later = ci.command("git", "rev-parse", "HEAD", cwd=seed, capture_output=True).stdout.strip()
    github_output = tmp_path / "github-output"
    result = in_process(ROOT / "scripts/ci.py", "filter-trial", "--plan", saved, "--index", 0,
                        "--fetch", "--github-output", github_output, cwd=clone)
    assert result.returncode == 0, result.stdout + result.stderr
    assert github_output.read_text().strip() == "run=true"
    fetched = ci.command("git", "rev-parse", "refs/remotes/origin/main", cwd=clone, capture_output=True).stdout.strip()
    assert fetched == later
    shallow = ci.command("git", "rev-parse", "--is-shallow-repository", cwd=clone, capture_output=True).stdout.strip()
    assert shallow == "false"


def test_filter_trial_skips_recorded_regrades_and_stops_when_task_changed(tmp_path):
    """A regrade CI job skips rows already recorded with the planned checks and fails if the task changed on main."""
    from ethevals.job_config import load_job
    from ethevals.jobs import plan
    from ethevals.trial_rows import results_row, write_rows
    ci = ci_script()

    config_path = job_config(tmp_path, "free")
    repo, task, _ = init_trial_repo(tmp_path)
    config = load_job(config_path)
    # Create two saved trial rows on the initial checks, then change tests/test.sh so both plan a regrade.
    items = plan([task], config, [], n_attempts=2)["missing"]
    old_rows = []
    for index, item in enumerate(items):
        folder = tmp_path / f"saved-{index}"
        recorded_trial(folder, task)
        old_rows.append(results_row(folder, item))
    (task / "tests/test.sh").write_text("#!/bin/sh\n# updated checks\nexit 0\n")
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", "Update checks", cwd=repo)
    planned = ci.command("git", "rev-parse", "HEAD", cwd=repo, capture_output=True).stdout.strip()
    ci.command("git", "update-ref", "refs/remotes/origin/main", planned, cwd=repo)
    previous = tmp_path / "previous.jsonl"
    write_rows(previous, old_rows)
    saved = tmp_path / "plan"
    planned_out = in_process(ROOT / "scripts/ci.py", "plan-trials", "--config", config_path,
                             "--tasks", task, "--budget", 1, "--n-attempts", 2,
                             "--rows", previous, "--output", saved, cwd=repo)
    assert planned_out.returncode == 0, planned_out.stdout + planned_out.stderr
    regrades = json.loads((saved / "regrades.json").read_text())[0]["regrades"]
    assert [item["trial"] for item in regrades] == [1, 2]
    # Trial 1's regrade is already recorded on ci/results; trial 2 is still at the old checks generation.
    recorded_trial_1 = {**old_rows[0], "checks_hash": regrades[0]["checks_hash"],
                        "checks_inputs": regrades[0]["checks_inputs"],
                        "checks_generation": regrades[0]["checks_generation"]}
    commit_rows_on_ref(repo, "refs/remotes/origin/ci/results", [recorded_trial_1, old_rows[1]], base=planned)
    github_output = tmp_path / "regrade-partial"
    partial = in_process(ROOT / "scripts/ci.py", "filter-trial", "--regrade", "--plan", saved, "--index", 0,
                         "--github-output", github_output, cwd=repo)
    assert partial.returncode == 0, partial.stdout + partial.stderr
    assert github_output.read_text().strip() == "run=true"
    assert ("Skipping regrade question, local/model, agent, trial 1: "
            "already recorded with the planned checks (checks generation 1, retry 0).") in partial.stdout.splitlines()
    assert [item["trial"] for item in json.loads((saved / "regrades.json").read_text())[0]["regrades"]] == [2]
    # Changing the task on main stops the remaining regrade trial 2 with exit 1.
    ci.command("git", "checkout", "-q", "main", cwd=repo)
    (task / "tests/test.sh").write_text("#!/bin/sh\n# changed again\nexit 0\n")
    ci.command("git", "add", ".", cwd=repo)
    ci.command("git", "commit", "-q", "-m", "Change checks again", cwd=repo)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD", cwd=repo)
    ci.command("git", "checkout", "-q", "--detach", planned, cwd=repo)
    stopped = in_process(ROOT / "scripts/ci.py", "filter-trial", "--regrade", "--plan", saved, "--index", 0, cwd=repo)
    assert stopped.returncode == 1
    assert ("Stopped question, local/model, agent, trial 2: "
            "the task changed on main since this plan. Start a new CI run on main.") in stopped.stderr.splitlines()
    # Once trial 2's regrade is also recorded, nothing remains even if main later moved.
    recorded_trial_2 = {**old_rows[1], "checks_hash": regrades[1]["checks_hash"],
                        "checks_inputs": regrades[1]["checks_inputs"],
                        "checks_generation": regrades[1]["checks_generation"]}
    commit_rows_on_ref(repo, "refs/remotes/origin/ci/results", [recorded_trial_1, recorded_trial_2], base=planned)
    github_output = tmp_path / "regrade-all-done"
    done = in_process(ROOT / "scripts/ci.py", "filter-trial", "--regrade", "--plan", saved, "--index", 0,
                      "--github-output", github_output, cwd=repo)
    assert done.returncode == 0, done.stdout + done.stderr
    assert github_output.read_text().strip() == "run=false"
    assert "Nothing left to execute." in done.stdout.splitlines()
