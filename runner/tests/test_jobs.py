import json
import re
from pathlib import Path

from support import cli, in_process, job_config, question_and_vault, recorded_trial, task_folder
import pytest


def test_catalog_hashes_every_real_task_with_harbors_package_digest(tmp_path):
    from harbor.publisher.packager import Packager
    from ethevals.jobs import write_catalog

    paths = sorted(path.parent for path in (Path(__file__).resolve().parents[2] / "tasks").glob("*/task.toml"))
    write_catalog(paths, tmp_path)
    entries = json.loads((tmp_path / "catalog.json").read_text())["tasks"]
    assert len(entries) == len(paths)
    assert [entry["hash"] for entry in entries] == [
        "sha256:" + Packager.compute_content_hash(path)[0] for path in paths]


def test_catalog_lists_the_jobs_model_names(tmp_path):
    from ethevals.job_config import load_job
    from ethevals.jobs import write_catalog

    write_catalog([task_folder(tmp_path)], tmp_path / "catalog")
    catalog = json.loads((tmp_path / "catalog/catalog.json").read_text())
    assert catalog["models"] == [model.name for model in load_job().models.values()]
    assert catalog["n_attempts"] == load_job().n_attempts


@pytest.mark.parametrize("parent", ["act", "swaps", "group/tasks"])
def test_catalog_refuses_a_nested_task_folder(tmp_path, parent):
    task = task_folder(tmp_path)
    nested = task.parent / parent / task.name
    nested.parent.mkdir(parents=True)
    task.rename(nested)
    result = in_process("-m", "ethevals.cli", "catalog", "--tasks", nested, "--output", tmp_path / "catalog")
    assert result.returncode == 2
    assert "tasks sit flat under tasks/<slug>/" in result.stderr


def test_row_builder_refuses_a_saved_trial_with_a_different_lock_digest(tmp_path):
    import shutil
    from ethevals.trial_rows import results_row

    folder = tmp_path / "trial"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/recorded-trial", folder)
    metadata = json.loads((folder / "board.json").read_text())
    lock = {"task": {"name": "buidlguidl/question", "type": "local", "digest": "sha256:" + "0" * 64}}
    (folder / "lock.json").write_text(json.dumps(lock))
    with pytest.raises(ValueError, match="task digest differs from the plan"):
        results_row(folder, metadata)


def test_board_job_uses_harbor_timeouts_without_overrides(tmp_path, monkeypatch):
    import asyncio
    from harbor.job import Job
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    config, task = load_job(job_config(tmp_path, "free")), task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    assert "time_limit" not in report["missing"][0]

    class Planned(Exception):
        pass

    async def capture(config):
        assert [(agent.name, agent.kwargs, agent.override_timeout_sec) for agent in config.agents] == [
            ("nop", {"version": "1.0.0"}, None)]
        assert ([item.path for item in config.tasks], config.verifier.override_timeout_sec) == ([task.resolve()], None)
        raise Planned

    monkeypatch.setattr(Job, "create", capture)
    with pytest.raises(Planned):
        asyncio.run(run(report, config, tmp_path / "out", []))


@pytest.mark.parametrize("record,mode,compose,saved_work,recorded", [
    (True, "agent", False, False, True), (False, "agent", False, False, False),
    (True, "agent", True, False, False), (True, "model-only", False, False, False),
    (True, "agent", False, True, False)])
def test_board_job_records_only_where_harbor_supports_it(tmp_path, monkeypatch, record, mode, compose, saved_work,
                                                         recorded):
    # Harbor refuses to start a Compose environment with recording on; a Model only trial and a saved-work regrade
    # have no agent work to record.
    import asyncio
    from harbor.job import Job
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    config, task = load_job(job_config(tmp_path, "free")), task_folder(
        tmp_path, pillar="knowledge" if mode == "model-only" else None)
    config.record = record
    config.modes = config.agents["local"].modes = [mode]
    if compose:
        (task / "environment/docker-compose.yaml").write_text("services:\n  main: {}\n")
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    if saved_work:
        regrade = {**report["missing"][0], "kind": "workspace", "saved_work": {"trial": str(tmp_path / "saved")}}
        report = {**report, "missing": [], "regrades": [regrade]}

    class Planned(Exception):
        pass

    async def capture(config):
        assert config.environment.record is recorded
        raise Planned

    monkeypatch.setattr(Job, "create", capture)
    with pytest.raises(Planned):
        asyncio.run(run(report, config, tmp_path / "out", []))


@pytest.mark.parametrize("agent,version", [("opencode", "1.18.33"), ("nop", "1.0.0")])
def test_board_job_hands_the_model_effort_to_harbor(tmp_path, monkeypatch, agent, version):
    # A row records the model's effort, so an agent that cannot take it must not run at its own default.
    import asyncio
    from harbor.job import Job
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    path, task = job_config(tmp_path, "free"), task_folder(tmp_path)
    data = json.loads(path.read_text())
    data["models"]["local"]["effort"] = "high"
    data["agents"]["local"].update(harness=agent, version=version)
    path.write_text(json.dumps(data))
    config = load_job(path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)

    class Planned(Exception):
        pass

    async def capture(config):
        from harbor.agents.factory import AgentFactory
        if agent == "nop":
            with pytest.raises(ValueError, match="does not support reasoning_effort"):
                AgentFactory.create_agent_from_config(config.agents[0], logs_dir=tmp_path / "agent")
        else:
            created = AgentFactory.create_agent_from_config(config.agents[0], logs_dir=tmp_path / "agent")
            # OpenCode's model variant sets the provider's effort.
            assert "--variant high" in created.build_cli_flags()
        raise Planned

    monkeypatch.setattr(Job, "create", capture)
    with pytest.raises(Planned):
        asyncio.run(run(report, config, tmp_path / "out", []))


def test_plan_reserves_no_agent_spend_for_a_subscription_but_run_requires_budget(tmp_path):
    config, task = job_config(tmp_path), task_folder(tmp_path)
    args = ["--config", config, "--tasks", task, "--output", tmp_path / "out",
            "--rows", tmp_path / "missing.jsonl"]
    planned = cli("-m", "ethevals.cli", "plan", *args)
    assert planned.returncode == 0, planned.stderr
    report = json.loads(planned.stdout)
    assert [(row["trial"], row["retry"], row["agent_reserve_usd"]) for row in report["missing"]] == [
        (1, 0, 0), (2, 0, 0)]
    assert report["worst_case_usd"] == 0
    refused = cli("-m", "ethevals.cli", "run", *args)
    assert refused.returncode == 2
    assert "requires --budget" in refused.stderr
    assert not (tmp_path / "out/jobs").exists()


def test_model_only_plans_only_declared_tasks_and_configured_models(tmp_path):
    config, task = job_config(tmp_path, "api_key"), task_folder(tmp_path)
    data = json.loads(config.read_text())
    data["modes"] = ["model-only", "agent"]
    data["agents"]["bare"] = {**data["agents"]["local"],
                              "import_path": "ethevals.model_only:ModelOnlyAgent", "modes": ["model-only"]}
    config.write_text(json.dumps(data))
    quiz = tmp_path / "tasks/quiz"
    import shutil
    shutil.copytree(task, quiz)
    settings = quiz / "task.toml"
    settings.write_text(settings.read_text().replace('["agent"]', '["model-only", "agent"]')
                        .replace('pillar = "act"', 'pillar = "knowledge"').replace('buidlguidl/question', 'buidlguidl/quiz'))
    args = ["--config", config, "--tasks", task, quiz, "--n-attempts", 1,
            "--output", tmp_path / "out", "--rows", tmp_path / "none"]
    result = in_process("-m", "ethevals.cli", "plan", *args)
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert [(row["task_id"], row["agent_key"], row["mode"], row["model"])
            for row in report["missing"]] == [
        ("question", "local", "agent", "local/model"),
        ("quiz", "local", "agent", "local/model"),
        ("quiz", "bare", "model-only", "local/model")]
    assert report["worst_case_usd"] == 18
    selected = in_process("-m", "ethevals.cli", "plan", *args, "--agents", "bare", "--modes", "model-only")
    assert selected.returncode == 0, selected.stderr
    assert [(row["task_id"], row["paid_by"]) for row in json.loads(selected.stdout)["missing"]] == [
        ("quiz", "api_key")]


def test_row_builder_reads_a_recorded_real_trial(tmp_path):
    from ethevals.trial_rows import results_row

    # The recorded board.json predates ADR 0056, so it names the harness agent.
    folder = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    metadata = json.loads((folder / "board.json").read_text())
    row = results_row(folder, metadata, trajectory_url="https://example.org/trajectory.json")
    assert (row["task_id"], row["status"], row["paid_by"], row["model_cost_usd"], row["total_tokens"]) == (
        "question", "passed", "free", 0, 0)
    assert (row["harness"], row["harness_version"]) == ("oracle", "1.0.0")
    assert "agent" not in row and "agent_version" not in row
    assert row["checks"] == {"unit": {"passed": True, "reason": "The final reply matches."}}
    assert row["trajectory_url"] == "https://example.org/trajectory.json"
    assert row["total_seconds"] > 0


def agent_step(prompt, completion, **cost):
    return {"source": "agent", "message": "Done.", "metrics": {"prompt_tokens": prompt, "completion_tokens": completion, **cost}}


STEPS = [{"source": "user", "message": "Go."}, agent_step(1000, 200, cost_usd=0.25), agent_step(0, 0),
         agent_step(3000, 10, cost_usd=0.5)]
LINKED = {"source": "agent", "message": "Done.", "observation": {"results": [
    {"content": "Done.", "subagent_trajectory_ref": [{"trajectory_id": "child"}]}]}}


def costed_row(tmp_path, trajectory, *, paid_by="plan", harbor_total=None, harness="claude-code"):
    import shutil
    from ethevals.task_hashes import current_names
    from ethevals.trial_rows import results_row

    folder = tmp_path / "trial"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/recorded-trial", folder)
    metadata = {**current_names(json.loads((folder / "board.json").read_text())), "paid_by": paid_by, "harness": harness}
    result = json.loads((folder / "result.json").read_text())
    result["agent_result"] = {"n_input_tokens": 4000, "n_output_tokens": 210, "cost_usd": harbor_total}
    (folder / "result.json").write_text(json.dumps(result))
    (folder / "agent/trajectory.json").unlink()
    if trajectory:
        (folder / "agent/trajectory.json").write_text(json.dumps(trajectory))
    row = results_row(folder, metadata)
    return row["model_cost_usd"], row["cost_source"]


# Protects: a paid Claude Code trial whose total Harbor dropped gets the sum of its step costs, and a trial with a total
# or a free one keeps its own. Red when Fable trials lose their cost again, or a real $0 total is taken for a missing one.
@pytest.mark.parametrize("options, expected", [
    ({"paid_by": "plan"}, (0.75, "harbor")),
    ({"paid_by": "api_key"}, (0.75, "harbor")),
    ({"harbor_total": 0.9}, (0.9, "harbor")),
    ({"harbor_total": 0.0}, (0.0, "harbor")),
    ({"paid_by": "free"}, (0.0, "free")),
    ({"harness": "codex"}, (None, "unavailable")),
], ids=["plan", "API key", "Harbor has a total", "Harbor's total is $0", "free", "another harness"])
def test_a_claude_code_trial_without_a_harbor_total_gets_its_step_costs(tmp_path, options, expected):
    assert costed_row(tmp_path, {"steps": STEPS}, **options) == expected


# Protects: a cost the steps cannot fully supply stays unknown. Red when a row records part of a trial's cost, or a number
# the board rejects.
@pytest.mark.parametrize("trajectory", [
    None,
    {"steps": STEPS[:1]},
    {"steps": [*STEPS, agent_step(40, 0)]},
    {"steps": [*STEPS, agent_step(0, 40)]},
    {"steps": STEPS, "subagent_trajectories": [{"steps": [agent_step(40, 5)]}]},
    {"steps": [*STEPS, LINKED]},
    *({"steps": [*STEPS, agent_step(40, 5, cost_usd=cost)]} for cost in (True, -0.1, float("nan"), float("inf"), 10**400)),
    {"steps": [agent_step(40, 5, cost_usd=1e308)] * 2},
], ids=["no trajectory", "no step used tokens", "unpriced input", "unpriced output", "nested subagent", "linked subagent",
        "boolean", "negative", "NaN", "infinite", "integer past a float", "sum past a float"])
def test_incomplete_or_invalid_step_costs_leave_the_cost_unknown(tmp_path, trajectory):
    assert costed_row(tmp_path, trajectory) == (None, "unavailable")


def test_recovery_skips_unreadable_metadata_and_keeps_current_trials(tmp_path):
    import shutil
    from ethevals.trial_rows import recover_rows

    fixture = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    for name in ("current", "unreadable"):
        job = tmp_path / "jobs" / name
        shutil.copytree(fixture, job / "trial")
        metadata = json.loads((fixture / "board.json").read_text())
        if name == "unreadable":
            del metadata["retry"]
        (job / "board.json").write_text(json.dumps(metadata))
    rows = recover_rows(tmp_path)
    assert [(row["task_id"], row["retry"], row["status"]) for row in rows] == [
        ("question", 0, "passed")]


def test_skill_edits_repeat_only_skills_trials(tmp_path, monkeypatch):
    import asyncio
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    config, task = load_job(job_config(tmp_path, "free")), task_folder(tmp_path)
    config.modes = ["model-only", "agent", "skills"]
    config.agents["local"].modes = ["agent", "skills"]
    config.agents["bare"] = config.agents["local"].model_copy(update={"modes": ["model-only"]})
    settings = task / "task.toml"
    settings.write_text(settings.read_text().replace('["agent"]', '["model-only", "agent", "skills"]')
                        .replace('pillar = "act"', 'pillar = "knowledge"'))
    skill = tmp_path / "skills/units/SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("---\nname: units\ndescription: Units.\n---\nOne metre.\n")
    monkeypatch.setattr("ethevals.skills.SKILL_BUNDLE", skill.parent.parent)
    report = plan([task], config, [], n_attempts=1)
    before = report["missing"]
    assert [(row["mode"], row["skills_hash"] is not None) for row in before] == [
        ("agent", False), ("skills", True), ("model-only", False)]
    previous = [{**row, "status": "passed"} for row in before]
    assert plan([task], config, previous, n_attempts=1)["missing_trials"] == 0
    skill.write_text(skill.read_text().replace("One metre.", "Two metres."))
    after = plan([task], config, previous, n_attempts=1)["missing"]
    assert [(row["mode"], row["trial"], row["retry"]) for row in after] == [("skills", 1, 0)]
    assert after[0]["task_hash"] == before[1]["task_hash"]
    assert after[0]["skills_hash"] != before[1]["skills_hash"]
    with pytest.raises(ValueError, match="The skill bundle differs from the plan"):
        asyncio.run(run(budget_check(report, 0), config, tmp_path / "out", []))
    assert not (tmp_path / "out/jobs").exists()


def test_published_trajectory_enriches_the_same_attempt_and_a_later_error_stays_latest():
    from ethevals.trial_rows import fold_rows, results_row

    folder = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    row = results_row(folder, json.loads((folder / "board.json").read_text()))
    published = {**row, "trajectory_url": "https://example.org/trajectory.json"}
    assert fold_rows([row], [published])[0]["trajectory_url"] == "https://example.org/trajectory.json"
    assert fold_rows([published], [row])[0]["trajectory_url"] == "https://example.org/trajectory.json"
    later = {**row, "retry": 1, "status": "error", "error_kind": "execution", "error_reason": "Agent stopped."}
    assert [(item["retry"], item["status"]) for item in fold_rows([published], [later])] == [(1, "error")]


def test_planner_recovers_finished_trials_and_repeats_changed_tasks(tmp_path):
    import shutil
    from ethevals.job_config import load_job
    from ethevals.jobs import plan, task_entry
    from ethevals.trial_rows import previous_rows

    config, task = load_job(job_config(tmp_path, "free")), task_folder(tmp_path)
    config.agents["local"].harness = "oracle"
    folder = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    metadata = json.loads((folder / "board.json").read_text())
    metadata["task_hash"] = task_entry(task)["hash"]
    metadata.update({key: task_entry(task)[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs")})
    metadata["effort"] = config.models["local"].effort
    job = tmp_path / "out/jobs/recorded"
    shutil.copytree(folder, job / "trial")
    (job / "board.json").write_text(json.dumps(metadata))
    prior = previous_rows(tmp_path / "out", tmp_path / "none")
    pending = plan([task], config, prior)
    assert [(row["trial"], row["retry"]) for row in pending["missing"]] == [(2, 0)]
    (task / "instruction.md").write_text("Name a different unit.\n")
    assert [(row["trial"], row["retry"]) for row in plan([task], config, prior)["missing"]] == [(1, 0), (2, 0)]


def test_api_key_budget_reserves_remaining_executions_and_retains_exhausted_errors(tmp_path):
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan

    config, task = load_job(job_config(tmp_path, "api_key")), task_folder(tmp_path)
    missing = plan([task], config, [])["missing"]
    previous = [{**row, "status": "error", "retry": index} for index, row in enumerate(missing)]
    report = budget_check(plan([task], config, previous), 2)
    assert [(row["trial"], row["retry"], row["remaining_executions"], row["worst_case_usd"])
            for row in report["missing"]] == [(1, 1, 1, 3)]
    assert [(row["trial"], row["retry"]) for row in report["exhausted_errors"]] == [(2, 1)]
    assert (report["worst_case_usd"], report["within_budget"]) == (3, False)


# NonZeroAgentExitCodeError retries under Harbor 0.24.0's exclusions and not under 0.28.0's default.
@pytest.mark.parametrize("exception", ["AgentAuthenticationError", "RewardFileNotFoundError", "AgentTimeoutError",
                                       "NonZeroAgentExitCodeError"])
def test_retry_planning_uses_harbor_exclusions_and_stops_at_the_retry_limit(tmp_path, exception):
    import shutil
    from ethevals.job_config import load_job
    from ethevals.jobs import plan
    from ethevals.trial_rows import results_row

    config, task = load_job(job_config(tmp_path, "api_key")), task_folder(tmp_path)
    item = plan([task], config, [], n_attempts=1)["missing"][0]
    folder = tmp_path / "saved"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/recorded-trial", folder)
    result_path = folder / "result.json"
    result = json.loads(result_path.read_text())
    result["exception_info"] = {
        "exception_type": exception, "exception_message": "The agent failed.",
        "exception_traceback": "", "occurred_at": result["finished_at"],
    }
    result["verifier_result"] = None
    result_path.write_text(json.dumps(result))
    (folder / "verifier/reward.json").unlink()
    saved = results_row(folder, item)
    assert (saved["status"], saved["error_kind"], saved["retry"]) == ("error", exception, 0)
    report = plan([task], config, [saved], n_attempts=1)
    if exception == "NonZeroAgentExitCodeError":
        assert [(row["trial"], row["retry"], row["worst_case_usd"])
                for row in report["missing"]] == [(1, 1, 3)]
        saved["retry"] = 1
        report = plan([task], config, [saved], n_attempts=1)
    assert (report["missing"], report["exhausted_errors"], report["worst_case_usd"]) == ([], [saved], 0)


@pytest.mark.parametrize("saved_config,real_trial", [
    ("empty", False), ("truncated", False), ("legacy-docker", False),
    pytest.param("empty", True, marks=pytest.mark.docker), pytest.param("truncated", True, marks=pytest.mark.docker)])
def test_recovery_restarts_a_job_interrupted_at_its_first_config_write(tmp_path, monkeypatch, saved_config, real_trial):
    import asyncio
    import shutil
    from harbor.job import Job
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    config = load_job(job_config(tmp_path, "free"))
    task = tmp_path / "question"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/question", task)
    config.agents["local"].harness = "oracle"
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    output = tmp_path / "out"
    partial = {"empty": "", "truncated": '{"job_name":'}

    async def interrupted(job):
        # Older jobs saved Harbor's built-in Docker provider. Harbor refuses a different provider on resume.
        if saved_config == "legacy-docker":
            from harbor.models.trial.config import EnvironmentConfig
            job.config.environment = EnvironmentConfig(type="docker")
            contents = job.config.model_dump_json()
        else:
            contents = partial[saved_config]
        (job.job_dir / "config.json").write_text(contents)
        raise RuntimeError("Stopped during the first config write.")

    original_run = Job.run
    monkeypatch.setattr(Job, "run", interrupted)
    with pytest.raises(RuntimeError, match="Stopped during the first config write"):
        asyncio.run(run(report, config, output, []))
    job_folder = next((output / "jobs").iterdir())
    if saved_config in partial:
        assert (job_folder / "config.json").read_text() == partial[saved_config]

    async def finished(job):
        if saved_config == "legacy-docker":
            assert job.config.environment.type == "docker"
        recorded_trial(job.job_dir / "trial", task)

    monkeypatch.setattr(Job, "run", original_run if real_trial else finished)
    assert asyncio.run(run(report, config, output, [])) is True
    row = json.loads((output / "rows.jsonl").read_text())
    assert (row["trial"], row["retry"], row["status"]) == (1, 0, "passed")
    assert len(list((output / "jobs").glob("*/*/result.json"))) == 1


def test_execution_rejects_task_edits_after_admission(tmp_path):
    import asyncio
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run

    config, task = load_job(job_config(tmp_path, "free")), task_folder(tmp_path)
    report = budget_check(plan([task], config, [], n_attempts=1), 0)
    (task / "instruction.md").write_text("Name a different unit.\n")
    with pytest.raises(ValueError, match="The task differs from the plan"):
        asyncio.run(run(report, config, tmp_path / "out", []))
    assert not (tmp_path / "out/jobs").exists()


@pytest.mark.parametrize("budget", ["-1", "nan", "inf"])
def test_cli_rejects_bad_budgets_without_starting_harbor(tmp_path, budget):
    result = in_process("-m", "ethevals.cli", "run", "--config", job_config(tmp_path), "--tasks", task_folder(tmp_path),
                 "--budget", budget, "--output", tmp_path / "out", "--rows", tmp_path / "none")
    assert result.returncode == 2
    assert "finite, nonnegative" in result.stderr
    assert not (tmp_path / "out/jobs").exists()


def test_cli_rejects_an_api_key_reserve_above_the_budget(tmp_path):
    output = tmp_path / "out"
    result = in_process("-m", "ethevals.cli", "run", "--config", job_config(tmp_path, "api_key"),
                 "--tasks", task_folder(tmp_path), "--budget", 0, "--output", output,
                 "--rows", tmp_path / "none")
    assert result.returncode == 2
    assert "Budget exceeded; no trials started" in result.stderr
    report = json.loads((output / "plan.json").read_text())
    assert (report["missing_trials"], report["worst_case_usd"], report["within_budget"]) == (2, 12, False)
    assert not (output / "jobs").exists()


@pytest.mark.parametrize("selection,message", [
    (["--agents", "absent"], "Unknown agent: absent"),
    (["--models", "absent"], "Unknown model: absent"),
    (["--pillars", "act", "absent"], "Unknown pillar: absent"),
    (["--pillars", "security", "build"], "No selected tasks are in the selected pillars: build, security"),
    (["--modes", "skills"], "Selected modes must be listed in the job config"),
    (["--trial", "1"], None),
])
def test_cli_selects_configured_entries(tmp_path, selection, message):
    output = tmp_path / "out"
    result = in_process("-m", "ethevals.cli", "plan", "--config", job_config(tmp_path),
                 "--tasks", task_folder(tmp_path), "--output", output, "--rows", tmp_path / "none", *selection)
    if message:
        assert result.returncode == 2
        assert message in result.stderr
    else:
        assert result.returncode == 0, result.stderr
        assert [(row["trial"], row["model"], row["harness"]) for row in json.loads(result.stdout)["missing"]] == [
            (1, "local/model", "nop")]


def test_a_skills_plan_adds_a_pillar_or_model_without_repeating_recorded_trials(tmp_path):
    config = job_config(tmp_path, "api_key")
    data = json.loads(config.read_text())
    data["modes"] = data["agents"]["local"]["modes"] = ["agent", "skills"]
    data["models"]["second"] = {"name": "second/model"}
    data["agents"]["second"] = {**data["agents"]["local"], "model": "second"}
    config.write_text(json.dumps(data))
    tasks = question_and_vault(tmp_path)
    rows = tmp_path / "rows.jsonl"

    def planned(*selection):
        result = in_process("-m", "ethevals.cli", "plan", "--config", config, "--tasks", *tasks, "--rows", rows,
                            "--output", tmp_path / "out", "--n-attempts", 1, "--modes", "skills", *selection)
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)["missing"]

    def trials(missing):
        return [(row["task_id"], row["model"], row["mode"]) for row in missing]

    first = planned("--pillars", "knowledge", "--models", "local")
    assert trials(first) == [("question", "local/model", "skills")]
    rows.write_text("".join(json.dumps({**row, "schema_version": 8, "status": "passed"}) + "\n" for row in first))
    assert planned("--pillars", "knowledge", "--models", "local") == []
    assert trials(planned("--pillars", "knowledge", "security", "--models", "local")) == [("vault", "local/model", "skills")]
    assert trials(planned("--pillars", "knowledge")) == [("question", "second/model", "skills")]


def test_catalog_contains_only_public_task_fields(tmp_path):
    from harbor.publisher.packager import Packager
    # The catalog names a task with tests/answer.py as an answer task, whatever its pillar.
    task = task_folder(tmp_path, pillar="act", answer=True)
    (task / "tests/private.txt").write_text("Do not publish the verifier in the catalog.")
    output = tmp_path / "catalog"
    result = cli("-m", "ethevals.cli", "catalog", "--tasks", task, "--output", output)
    assert result.returncode == 0, result.stderr
    catalog = json.loads((output / "catalog.json").read_text())
    entry = catalog["tasks"][0]
    assert {key: value for key, value in entry.items() if key not in {
        "hash", "instruction_hash", "environment_hash", "checks_hash"}} == {
        "id": "question", "pillar": "act", "answer": True, "topic": "tokens", "stack": None,
        "name": "buidlguidl/question", "description": "Check a reply.",
        "instruction": "Name a unit.\n", "modes": ["agent"]}
    assert entry["hash"] == "sha256:" + Packager.compute_content_hash(task)[0]


def with_metadata(task, lines):
    """Replace the task's [metadata] keys, keeping any [metadata.checks] table."""
    settings = task / "task.toml"
    settings.write_text(re.sub(r"\[metadata\]\n(?:[^\[\n].*\n)*", "[metadata]\n" + lines + "\n", settings.read_text()))
    return task


@pytest.mark.parametrize("command", ["lint", "export-hf"])
def test_duplicate_slugs_fail_even_with_distinct_registry_names(tmp_path, command):
    concepts = task_folder(tmp_path)
    build = task_folder(tmp_path / "other", pillar="build")
    settings = build / "task.toml"
    settings.write_text(settings.read_text().replace("buidlguidl/question", "buidlguidl/page"))
    output = ["--output", tmp_path / "out"] if command == "export-hf" else []
    result = in_process("-m", "ethevals.cli", command, "--tasks", concepts, build, *output)
    assert result.returncode == 2
    assert "Duplicate task ID: question" in result.stderr


def test_catalog_carries_pillar_topic_stack_and_modes(tmp_path):
    question = with_metadata(task_folder(tmp_path, pillar="knowledge"),
                             'pillar = "knowledge"\ntopic = "signatures"\nmodes = ["model-only", "agent"]')
    page = task_folder(tmp_path / "page", pillar="build")
    page = page.rename(tmp_path / "tasks/page")
    settings = page / "task.toml"
    settings.write_text(settings.read_text().replace('name = "buidlguidl/question"', 'name = "buidlguidl/page"'))
    with_metadata(page, 'pillar = "build"\ntopic = "swaps"\nstack = ["contracts", "frontend"]\nmodes = ["agent"]')
    output = tmp_path / "catalog"
    result = in_process("-m", "ethevals.cli", "catalog", "--tasks", question, page, "--output", output)
    assert result.returncode == 0, result.stderr
    entries = json.loads((output / "catalog.json").read_text())["tasks"]
    assert {entry["id"]: (entry["pillar"], entry["topic"], entry["stack"], entry["modes"]) for entry in entries} == {
        "question": ("knowledge", "signatures", None, ["model-only", "agent"]),
        "page": ("build", "swaps", ["contracts", "frontend"], ["agent"])}
    assert not any("area" in entry or "layer" in entry for entry in entries)


def test_catalog_carries_check_tags(tmp_path):
    from ethevals.jobs import write_catalog

    task = task_folder(tmp_path, pillar="act")
    (task / "tests/Transfer.t.sol").write_text("function test_send() public {}\nfunction test_rounding() public {}\n")
    settings = task / "task.toml"
    settings.write_text(settings.read_text() + 'test_send = "gate"\ntest_rounding = "judgment"\n')
    output = tmp_path / "catalog"

    write_catalog([task], output)

    entry, = json.loads((output / "catalog.json").read_text())["tasks"]
    assert (entry["answer"], entry["checks"]) == (False, {"test_send": "gate", "test_rounding": "judgment"})


def test_catalog_lists_the_old_instructions_and_environments_a_task_carries_to_its_current_ones(tmp_path):
    from ethevals.jobs import write_catalog

    task = task_folder(tmp_path)
    write_catalog([task], tmp_path / "before")
    entry, = json.loads((tmp_path / "before/catalog.json").read_text())["tasks"]
    assert "carried_instruction_hashes" not in entry and "carried_environment_hashes" not in entry
    old = ["sha256:" + "b" * 64, "sha256:" + "a" * 64]
    stale = "sha256:" + "c" * 64
    (task / "carry.json").write_text(json.dumps({
        "instruction": {hash: entry["instruction_hash"] for hash in old},
        # A mapping to some other environment carries nothing.
        "environment": {old[0]: entry["environment_hash"], stale: "sha256:" + "d" * 64}}))

    write_catalog([task], tmp_path / "after")

    entry, = json.loads((tmp_path / "after/catalog.json").read_text())["tasks"]
    assert (entry["carried_instruction_hashes"], entry["carried_environment_hashes"]) == (sorted(old), [old[0]])


UNKNOWN_KEYS = "unknown metadata keys"
MODES = "metadata.modes must list unique modes"
PILLAR = "metadata.pillar must be one of"
KNOWLEDGE_ANSWER = "a knowledge task needs tests/answer.py"
KNOWLEDGE_MODES = "a knowledge task must declare the modes agent, model-only"
KNOWLEDGE_STACK = "a knowledge task has no metadata.stack"
MODEL_ONLY = "only knowledge tasks can declare model-only"
AGENT_REQUIRED = "task must declare agent"
TOPIC = "metadata.topic must be one of"
STACK = "metadata.stack must list unique values"
KNOWLEDGE = 'pillar = "knowledge"\ntopic = "swaps"\n'


@pytest.mark.parametrize("lines,message", [
    pytest.param('pillar = "act"\ntopic = "swaps"\narea = "Swaps"\nmodes = ["agent"]', UNKNOWN_KEYS, id="legacy-key"),
    pytest.param('pillar = "act"\ntopic = "swaps"', MODES, id="no-modes"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nmodes = []', MODES, id="empty-modes"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nmodes = ["internet"]', MODES, id="old-mode-name"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nmodes = ["agent", "agent"]', MODES, id="repeated-mode"),
    pytest.param('topic = "swaps"\nmodes = ["model-only", "agent"]', PILLAR, id="no-pillar"),
    pytest.param(KNOWLEDGE + 'modes = ["model-only"]', KNOWLEDGE_MODES, id="knowledge-without-agent"),
    pytest.param(KNOWLEDGE + 'modes = ["agent"]', KNOWLEDGE_MODES, id="knowledge-without-model-only"),
    pytest.param(KNOWLEDGE + 'stack = ["contracts"]\nmodes = ["model-only", "agent"]', KNOWLEDGE_STACK,
                 id="stack-on-knowledge"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nmodes = ["model-only", "agent"]', MODEL_ONLY,
                 id="model-only-outside-knowledge"),
    pytest.param('pillar = "build"\ntopic = "swaps"\nmodes = ["skills"]', AGENT_REQUIRED, id="skills-only-build"),
    pytest.param('pillar = "act"\nmodes = ["agent"]', TOPIC, id="no-topic"),
    pytest.param('pillar = "act"\ntopic = "Swaps"\nmodes = ["agent"]', TOPIC, id="unknown-topic"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nstack = "scripts"\nmodes = ["agent"]', STACK, id="stack-string"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nstack = []\nmodes = ["agent"]', STACK, id="empty-stack"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nstack = ["pages"]\nmodes = ["agent"]', STACK, id="unknown-stack"),
    pytest.param('pillar = "act"\ntopic = "swaps"\nstack = ["scripts", "scripts"]\nmodes = ["agent"]', STACK,
                 id="repeated-stack"),
])
def test_task_lint_refuses_bad_metadata(tmp_path, lines, message):
    task = with_metadata(task_folder(tmp_path), lines)
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", task)
    assert result.returncode == 2
    assert message in result.stderr


def test_task_lint_refuses_knowledge_without_answer_verifier(tmp_path):
    task = task_folder(tmp_path, pillar="knowledge")
    (task / "tests/answer.py").unlink()
    with_metadata(task, KNOWLEDGE + 'modes = ["model-only", "agent"]\n\n[metadata.checks]\nworks = "gate"')
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", task)
    assert result.returncode == 2
    assert KNOWLEDGE_ANSWER in result.stderr


def test_plan_matches_saved_rows_written_with_legacy_mode_and_agent_names(tmp_path):
    from ethevals.job_config import load_job
    from ethevals.jobs import plan
    from ethevals.trial_rows import read_rows, write_rows

    agent_task = task_folder(tmp_path / "a", pillar="act", modes=["agent"])
    swap = agent_task.with_name("swap")
    agent_task.rename(swap)
    (swap / "task.toml").write_text((swap / "task.toml").read_text().replace("buidlguidl/question", "buidlguidl/swap"))
    question_task = task_folder(tmp_path / "q", pillar="knowledge")
    config = load_job(job_config(tmp_path, "free"))
    config.modes = ["agent", "model-only"]
    config.agents["local"].modes = ["agent", "model-only"]
    initial = plan([swap, question_task], config, [], n_attempts=1)
    assert sorted((item["task_id"], item["mode"], item["harness"], item["harness_version"]) for item in initial["missing"]) == [
        ("question", "agent", "nop", "1.0.0"), ("question", "model-only", None, "1.0.0"), ("swap", "agent", "nop", "1.0.0")]
    # Rows saved before ADR 0054 and ADR 0056 name the modes internet and vanilla, and the harness agent.
    legacy_mode = {"agent": "internet", "model-only": "vanilla"}
    rows_file = tmp_path / "legacy-rows.jsonl"
    write_rows(rows_file, [{
        "schema_version": 8, "task_id": item["task_id"], "task_hash": item["task_hash"],
        "instruction_hash": item["instruction_hash"], "environment_hash": item["environment_hash"],
        "checks_hash": item["checks_hash"], "skills_hash": item["skills_hash"],
        "agent": item["harness"], "agent_version": item["harness_version"], "model": item["model"], "effort": item["effort"],
        "mode": legacy_mode[item["mode"]], "trial": item["trial"], "retry": 0, "status": "passed",
    } for item in initial["missing"]])
    saved = read_rows(rows_file)
    assert {(row["harness"], row["harness_version"]) for row in saved} == {("nop", "1.0.0"), (None, "1.0.0")}
    assert not any("agent" in row or "agent_version" in row for row in saved)
    after = plan([swap, question_task], config, saved, n_attempts=1)
    assert after["missing"] == []
    assert after["selected"] == initial["selected"]


@pytest.mark.parametrize("command", ["lint", "catalog", "plan", "export-hf"])
def test_task_package_names_must_be_unique(tmp_path, command):
    import shutil

    task = task_folder(tmp_path)
    other = task.with_name("other")
    shutil.copytree(task, other)
    args = ["--tasks", task, other]
    if command != "lint":
        args.extend(["--output", tmp_path / "out"])
    if command == "plan":
        args.extend(["--config", job_config(tmp_path)])
    # export-hf keeps one run in a fresh interpreter, the way a maintainer starts it.
    result = (cli if command == "export-hf" else in_process)("-m", "ethevals.cli", command, *args)
    assert result.returncode == 2
    assert "Duplicate task name: buidlguidl/question" in result.stderr
    if command == "export-hf":
        assert not (tmp_path / "out").exists()


@pytest.mark.parametrize("details", [
    {"reward": {"criteria": [{"name": "unit", "value": "true", "reasoning": "Matches."}]}},
    {"reward": {"criteria": [{"name": " ", "value": 1, "reasoning": "Matches."}]}},
    {},
])
def test_invalid_rewardkit_details_become_verification_errors(tmp_path, details):
    import shutil
    from ethevals.trial_rows import results_row

    fixture = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    shutil.copytree(fixture, tmp_path / "trial")
    metadata = json.loads((fixture / "board.json").read_text())
    path = tmp_path / "trial/verifier/reward-details.json"
    path.write_text(json.dumps(details))
    row = results_row(tmp_path / "trial", metadata)
    assert (row["status"], row["error_kind"], row["checks"]) == ("error", "verification", {})
    assert str(path) in row["error_reason"]


@pytest.mark.parametrize("phase,status", [("Agent", "passed"), ("Verifier", "error")])
def test_saved_timeout_keeps_its_limit_without_the_source_task(tmp_path, phase, status):
    import shutil
    from ethevals.trial_rows import results_row

    fixture = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    folder = tmp_path / "trial"
    shutil.copytree(fixture, folder)
    metadata = json.loads((fixture / "board.json").read_text())
    result_path = folder / "result.json"
    result = json.loads(result_path.read_text())
    message = f"{phase} execution timed out after 2.5 seconds"
    result["exception_info"] = {
        "exception_type": f"{phase}TimeoutError", "exception_message": message,
        "exception_traceback": "", "occurred_at": result["finished_at"],
    }
    result["config"]["task"]["path"] = str(tmp_path / "removed-task")
    if phase == "Verifier":
        result["verifier_result"] = None
        (folder / "verifier/reward.json").unlink()
    result_path.write_text(json.dumps(result))
    row = results_row(folder, metadata)
    assert (row["status"], row["limit"]) == (status, {"type": "time", "limit": 2.5, "reason": message})
    assert "time_limit" not in row


@pytest.mark.docker
@pytest.mark.parametrize("paid_by", ["api_key", "plan"])
def test_any_configured_agent_keeps_api_price_cost_when_a_subscription_or_key_pays(tmp_path, monkeypatch, paid_by):
    import os
    import shutil

    config = job_config(tmp_path, paid_by)
    data = json.loads(config.read_text())
    data["agents"]["local"]["harness"] = "local_agent:LocalAgent"
    data["agents"]["local"]["kwargs"] = {"delay": 6}
    config.write_text(json.dumps(data))
    fixture = Path(__file__).parent / "fixtures/harbor"
    task = tmp_path / "question"
    shutil.copytree(fixture / "question", task)
    settings = task / "task.toml"
    settings.write_text(settings.read_text() + "\n[agent]\ntimeout_sec = 5\n")
    monkeypatch.setenv("PYTHONPATH", str(fixture.resolve()) + os.pathsep + os.environ.get("PYTHONPATH", ""))
    result = cli("-m", "ethevals.cli", "run", "--config", config, "--tasks", task,
                 "--trial", 2, "--budget", 6 if paid_by == "api_key" else 0,
                 "--output", tmp_path / "out", "--rows", tmp_path / "none")
    assert result.returncode == 0, result.stdout + result.stderr
    row = json.loads((tmp_path / "out/rows.jsonl").read_text())
    assert (row["trial"], row["status"], row["model_cost_usd"], row["total_tokens"], row["paid_by"]) == (
        2, "passed", 0.01234, 110, paid_by)
    assert row["limit"]["type"] == "time"
    assert row["limit"]["limit"] == 5
    assert row["limit"]["reason"] == "Agent execution timed out after 5.0 seconds"
    assert "time_limit" not in row
    trial_config = json.loads(next((tmp_path / "out/jobs").glob("*/*/config.json")).read_text())
    assert trial_config["agent"]["kwargs"] == {"delay": 6, "version": "1.0.0"}
    assert (trial_config["agent"].get("override_timeout_sec"),
            trial_config.get("verifier", {}).get("override_timeout_sec")) == (None, None)


@pytest.mark.docker
@pytest.mark.parametrize("skills_dir", [None, "/opt/task-skills"])
def test_skills_trial_loads_captured_skill_bundle_through_harbor(tmp_path, monkeypatch, skills_dir):
    import asyncio
    import shutil
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run
    from ethevals.skills import load_skill_bundle
    from ethevals.trial_rows import previous_rows

    fixture = Path(__file__).parent / "fixtures/harbor"
    monkeypatch.syspath_prepend(str(fixture.resolve()))
    task = tmp_path / "question"
    shutil.copytree(fixture / "question", task)
    settings = task / "task.toml"
    settings.write_text(settings.read_text().replace('["agent"]', '["agent", "skills"]'))
    if skills_dir:
        with settings.open("a") as file:
            file.write(f'skills_dir = "{skills_dir}"\n')
    config = load_job(job_config(tmp_path, "free"))
    config.modes = config.agents["local"].modes = ["agent", "skills"]
    config.agents["local"].harness = "local_agent:SkillsAgent"
    captured = load_skill_bundle()
    report = budget_check(plan([task], config, [], n_attempts=1, skill_bundle=captured), 0)
    # A live skill bundle edit after planning cannot change the bytes that Harbor receives.
    changed = tmp_path / "changed-skills/units/SKILL.md"
    changed.parent.mkdir(parents=True)
    changed.write_text("---\nname: units\ndescription: Changed.\n---\nDifferent bytes.\n")
    monkeypatch.setattr("ethevals.skills.SKILL_BUNDLE", changed.parent.parent)
    output = tmp_path / "out"
    assert asyncio.run(run(report, config, output, [], skill_bundle=captured)) is True
    rows = previous_rows(output, tmp_path / "none")
    assert [(row["mode"], row["status"], row["skills_hash"]) for row in rows] == [
        ("agent", "passed", None), ("skills", "passed", captured.hash)]
    expected = {name.removeprefix("/skills/"): data.hex() for name, data in captured.files.items()}
    for row in rows:
        trial = Path(row["trajectory_file"]).parent.parent
        proof = json.loads((trial / "agent/skills.json").read_text())
        saved = json.loads((trial / "config.json").read_text())
        if row["mode"] == "skills":
            assert proof == {"directory": skills_dir or "/runtime/skills", "files": expected}
            assert saved["agent"]["skills"] == [str((output / "skills" / captured.hash).resolve())]
        else:
            assert proof == {"directory": skills_dir, "files": {}}
            assert saved["agent"].get("skills", []) == []
    assert plan([task], config, rows, n_attempts=1, skill_bundle=captured)["missing_trials"] == 0
    assert [(item["mode"], item["retry"]) for item in plan([task], config, rows, n_attempts=1)["missing"]] == [
        ("skills", 0)]


@pytest.mark.docker
def test_agent_trial_records_the_files_its_agent_writes(tmp_path, monkeypatch):
    import asyncio
    import shutil
    from ethevals.job_config import load_job
    from ethevals.jobs import budget_check, plan, run
    from ethevals.trial_rows import previous_rows

    fixture = Path(__file__).parent / "fixtures/harbor"
    monkeypatch.syspath_prepend(str(fixture.resolve()))
    task = tmp_path / "question"
    shutil.copytree(fixture / "question", task)
    config = load_job(job_config(tmp_path, "free"))
    config.agents["local"].harness = "local_agent:WritingAgent"
    config.record = True
    output = tmp_path / "out"
    assert asyncio.run(run(budget_check(plan([task], config, [], n_attempts=1), 0), config, output, [])) is True
    [row] = previous_rows(output, tmp_path / "none")
    assert row["status"] == "passed"
    recording = Path(row["trajectory_file"]).parent.parent / "workspace"
    revisions = [json.loads(line) for line in (recording / "history.jsonl").read_text().splitlines()]
    written = [entry for revision in revisions for path, entry in revision["changes"].items()
               if path.endswith("answer.txt") and entry]
    assert [(recording / "contents" / entry["digest"]).read_text() for entry in written] == ["metre"]


@pytest.mark.docker
def test_killed_job_resumes_without_repeating_its_finished_trial(tmp_path):
    import os
    import signal
    import subprocess
    import sys
    import time

    config = job_config(tmp_path, "free")
    data = json.loads(config.read_text())
    data["agents"]["local"]["harness"] = "oracle"
    config.write_text(json.dumps(data))
    task = Path(__file__).parent / "fixtures/harbor/question"
    output = tmp_path / "out"
    args = [sys.executable, "-m", "ethevals.cli", "run", "--config", str(config),
            "--tasks", str(task), "--output", str(output), "--rows", str(tmp_path / "none"), "--budget", "0"]
    with (tmp_path / "killed-stdout.txt").open("w") as stdout:
        process = subprocess.Popen(args, stdout=stdout, stderr=subprocess.STDOUT, start_new_session=True)
        finished = []
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline and process.poll() is None:
                for path in (output / "jobs").glob("*/*/result.json"):
                    try:
                        result = json.loads(path.read_text())
                    except ValueError:
                        continue
                    if result.get("finished_at") and not result.get("exception_info"):
                        finished.append(path)
                if finished:
                    os.killpg(process.pid, signal.SIGTERM)
                    break
                time.sleep(0.01)
            process.wait(timeout=20)
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
    assert process.returncode == -signal.SIGTERM
    assert len(finished) == 1
    before = finished[0].read_bytes()
    resumed = subprocess.run(args, capture_output=True, text=True, timeout=120)
    assert resumed.returncode == 0, resumed.stdout + resumed.stderr
    assert finished[0].read_bytes() == before
    assert len(list((output / "jobs").glob("*/*/result.json"))) == 2
    rows = [json.loads(line) for line in (output / "rows.jsonl").read_text().splitlines()]
    assert [(row["trial"], row["retry"], row["status"]) for row in rows] == [(1, 0, "passed"), (2, 0, "passed")]


@pytest.mark.docker
def test_cli_runs_a_real_oracle_and_recovers_rows_without_repeating_finished_trials(tmp_path):
    import shutil

    config = job_config(tmp_path, "free")
    data = json.loads(config.read_text())
    data["agents"]["local"]["harness"] = "oracle"
    data["n_attempts"] = 1
    config.write_text(json.dumps(data))
    task = Path(__file__).parent / "fixtures/harbor/question"
    output = tmp_path / "out"
    args = ["--config", config, "--tasks", task, "--output", output, "--rows", tmp_path / "absent.jsonl"]
    ran = cli("-m", "ethevals.cli", "run", *args, "--budget", "0")
    assert ran.returncode == 0, ran.stdout + ran.stderr
    row = json.loads((output / "rows.jsonl").read_text())
    assert (row["status"], row["trial"], row["model_cost_usd"], row["paid_by"], row["judge"]) == (
        "passed", 1, 0, "free", None)
    assert row["checks"] == {"unit": {"passed": True, "reason": "The final reply matches."}}
    assert json.loads(Path(row["trajectory_file"]).read_text())["steps"][-1]["message"] == "metre"
    assert row["trajectory_url"].startswith("/trajectories/")
    results = list((output / "jobs").glob("*/*/result.json"))
    assert len(results) == 1
    before = results[0].read_bytes()
    # A kill can lose the aggregate rows after Harbor saves the finished trial.
    (output / "rows.jsonl").unlink()
    resumed = cli("-m", "ethevals.cli", "run", *args)
    assert resumed.returncode == 0, resumed.stdout + resumed.stderr
    assert list((output / "jobs").glob("*/*/result.json")) == results
    assert results[0].read_bytes() == before
    assert json.loads((output / "rows.jsonl").read_text())["status"] == "passed"
    fixture = tmp_path / "recorded-trial"
    shutil.copytree(results[0].parent, fixture)


@pytest.mark.parametrize("source,expected_kind,expected_reason", [
    ("judge-error", "judge", "The judge needs CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY."),
    ("stale judge-error", "judge", "lists_every_proposal: judge timed out after 900s"),
    ("criterion-error", "judge", "lists_every_proposal: judge timed out after 900s"),
    ("guard-error", "judge", "Judge guard: guard timed out"),
    ("unnamed guardless error", "judge", "unnamed check: judge timed out after 900s"),
    ("programmatic-error", "RewardFileNotFoundError", "compile: build script crashed"),
    ("none", "RewardFileNotFoundError", "No reward file found at verifier/reward.json"),
])
def test_missing_reward_surfaces_judge_error_file_or_reward_details_error(
        tmp_path, source, expected_kind, expected_reason):
    """Behavior: when reward.json is unlinked on failure (RewardFileNotFoundError), results_row surfaces the concrete
    reason from reward-details.json or judge-error.txt instead of Harbor's path string (ADR 0053), and only a judge
    error changes the kind. Bugs: an opaque path message on the row, a malformed detail crashing the row, a stale
    judge note winning over fresh details, or a check error renamed to a kind Harbor retries, which reruns the agent."""
    import shutil
    from ethevals.job_config import load_job
    from ethevals.jobs import decide_saved_row
    from ethevals.trial_rows import results_row

    folder = tmp_path / "trial"
    shutil.copytree(Path(__file__).parent / "fixtures/harbor/recorded-trial", folder)
    metadata = json.loads((folder / "board.json").read_text())
    (folder / "verifier/reward.json").unlink()
    result = json.loads((folder / "result.json").read_text())
    result["exception_info"] = {
        "exception_type": "RewardFileNotFoundError",
        "exception_message": "No reward file found at verifier/reward.json",
        "exception_traceback": "",
        "occurred_at": "2026-12-20T00:00:00Z",
    }
    (folder / "result.json").write_text(json.dumps(result))
    details_path = folder / "verifier/reward-details.json"
    timed_out = {"name": "lists_every_proposal", "value": 0.0, "error": "judge timed out after 900s"}
    if source in {"judge-error", "stale judge-error"}:
        (folder / "verifier/judge-error.txt").write_text("The judge needs CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY.\n")
    if source in {"judge-error", "none"}:
        details_path.unlink()
    elif source in {"stale judge-error", "criterion-error"}:
        details_path.write_text(json.dumps({"reward": {"kind": "agent", "criteria": [timed_out]}}))
    elif source == "guard-error":
        details_path.write_text(json.dumps({"reward": {"kind": "agent", "guard": {"flagged": None, "error": "guard timed out"},
            "criteria": [{"name": "lists_every_proposal", "value": 1.0, "raw": "yes", "reasoning": "ok"}]}}))
    elif source == "unnamed guardless error":
        details_path.write_text(json.dumps({"reward": {"kind": "agent", "guard": None, "criteria": [
            {"value": 0.0, "error": "judge timed out after 900s"}]}}))
    else:
        details_path.write_text(json.dumps({"reward": {"kind": "programmatic", "criteria": [
            {"name": "compile", "value": 0.0, "error": "build script crashed"}]}}))
    row = results_row(folder, metadata)
    assert (row["status"], row["error_kind"], row["error_reason"]) == ("error", expected_kind, expected_reason)
    # The trial finished, so its first verifier error spends no agent retry.
    current = {key: row[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs")}
    assert decide_saved_row({**row, "retry": 0}, current, load_job().retry) == {"action": "exhausted"}
