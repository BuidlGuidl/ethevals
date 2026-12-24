"""Plan missing trials and run them through Harbor."""
import hashlib
import json
import math
import os
import sys
from pathlib import Path

from harbor.job import Job
from harbor.models.job.config import JobConfig
from harbor.models.task.task import Task
from harbor.agents.factory import AgentFactory
from harbor.models.trial.config import AgentConfig
from harbor.publisher.packager import Packager
from pydantic import ValidationError

from .files import write_whole
from .job_config import AgentSettings, JobSettings, ModelSettings, check_credentials, check_judge_key, load_job
from .harbor_tasks import PILLARS, TRIAL_DOCKER, is_answer_task, lint_task, lint_tasks, task_host_variables, task_judges
from .skills import SkillBundle, load_skill_bundle
from .task_hashes import current_names, task_hashes
from .secret_check import check_output, remember_secrets, secret_values
from .trial_rows import fold_rows, normalized_row, recover_rows, trial_identity, write_rows
from .regrade import prepare_regrades, regrade_options, run_regrades
from .refusals import classify_job_folder

# Errors the verifier or judge raised after the agent finished; its saved work can take a regrade (ADR 0053).
VERIFIER_ERRORS = frozenset({
    "judge", "verification", "RewardFileNotFoundError", "RewardFileEmptyError",
    "VerifierOutputParseError", "VerifierTimeoutError"})


def task_entry(path: Path, config: JobSettings | None = None) -> dict:
    return _task_entry(path, lint_task(path, config), config or load_job())


def _task_entry(path: Path, task: Task, config: JobSettings) -> dict:
    metadata = task.config.metadata
    digest, _ = Packager.compute_content_hash(path)
    judge = config.judge.identity() if task_judges(path) else None
    # lint_task has checked the metadata; a knowledge task has no stack.
    return {"id": path.name, "hash": "sha256:" + digest, "pillar": metadata.get("pillar"),
            **task_hashes(path, judge),
            "topic": metadata["topic"], "stack": metadata.get("stack"),
            "answer": is_answer_task(path), **({"checks": metadata["checks"]} if "checks" in metadata else {}),
            "name": task.name, "description": task.config.task.description,
            "instruction": (path / "instruction.md").read_text(), "modes": metadata["modes"]}


def write_catalog(paths: list[Path], output: Path) -> None:
    job = load_job()
    entries = []
    for path, task in lint_tasks(paths, job).items():
        entry = _task_entry(path, task, job)
        del entry["checks_inputs"]
        # The board shows a carried old row until the trial has a row on the current instruction and environment.
        options = regrade_options(path)
        for key in ("instruction", "environment"):
            if carried := carried_hashes(options, key, entry[f"{key}_hash"]):
                entry[f"carried_{key}_hashes"] = carried
        entries.append(entry)
    output.mkdir(parents=True, exist_ok=True)
    models = [model.name for model in job.models.values()]
    catalog = {"tasks": entries, "skills_hash": load_skill_bundle().hash, "models": models, "n_attempts": job.n_attempts}
    (output / "catalog.json").write_text(json.dumps(catalog, indent=2) + "\n")


REDO_KEYS = ("task_id", "harness", "model", "effort", "mode", "trial")


def harbor_agent(agent: AgentSettings, model: ModelSettings) -> AgentConfig:
    """Harbor's config for an agent entry, with its merged model kwargs, agent kwargs, version, and env.
    Harbor calls the harness an agent; this is where the runner translates (ADR 0056).
    Harbor prefers a known name over import_path, so pass only one."""
    return AgentConfig(name=None if agent.import_path else agent.harness, import_path=agent.import_path,
                       model_name=model.name, kwargs={**model.kwargs, **agent.kwargs, "version": agent.version}, env=agent.env)


def read_redo(path: Path) -> list[dict]:
    """Read the redo list: saved trials to run once more, each named by its row's completed_at."""
    entries = json.loads(path.read_text()) if path.is_file() else []
    if isinstance(entries, list):
        entries = [current_names(entry) if isinstance(entry, dict) else entry for entry in entries]
    keys = {*REDO_KEYS, "completed_at", "reason"}
    if not isinstance(entries, list) or any(
            not isinstance(entry, dict) or set(entry) != keys
            or any(not isinstance(entry[key], str) or not entry[key].strip() for key in ("task_id", "model", "mode", "completed_at", "reason"))
            or type(entry["trial"]) is not int for entry in entries):
        raise ValueError(f"{path}: each entry needs {', '.join(sorted(keys))}, with a finished trial's completed_at")
    entries = [normalized_row(entry) for entry in entries]
    if len({tuple(entry[key] for key in REDO_KEYS) for entry in entries}) != len(entries):
        raise ValueError(f"{path}: a trial is listed twice")
    return entries


def carried_hashes(options: dict, key: str, current: str) -> list[str]:
    """The old instruction, environment, or checks hashes that the task's carry.json carries to the current one."""
    return sorted(old for old, new in options["carry"][key].items() if new == current)


def carried_rows(rows: list[dict], task: dict) -> list[dict]:
    """Move saved rows onto the current instruction and environment when carry.json carries their old ones.

    For each trial, a row with fewer carried hashes wins, so a row on the current instruction beats one carried to it.
    """
    instructions = {task["instruction_hash"], *carried_hashes(task["regrade"], "instruction", task["instruction_hash"])}
    environments = {task["environment_hash"], *carried_hashes(task["regrade"], "environment", task["environment_hash"])}
    groups = {}
    for row in rows:
        if (row.get("task_id") != task["id"] or row.get("instruction_hash") not in instructions
                or row.get("environment_hash") not in environments):
            continue
        rank = sum(row[f"{key}_hash"] != task[f"{key}_hash"] for key in ("instruction", "environment"))
        if rank:
            groups.setdefault(rank, []).append(
                {**row, "instruction_hash": task["instruction_hash"], "environment_hash": task["environment_hash"]})
    carried = {}
    for rank in sorted(groups, reverse=True):
        carried.update({trial_identity(row): row for row in fold_rows(groups[rank])})
    return list(carried.values())


def changed_inputs(row: dict, current: dict) -> set[str]:
    before, after = row.get("checks_inputs", {}), current["checks_inputs"]
    return {key for key in before.keys() | after.keys() if before.get(key) != after.get(key)}


def regrade_route(changed: set[str], options: dict, *, named: bool, errored: bool) -> dict:
    """The saved-work route for a finished row whose checks changed, or the reason it needs a rerun.
    An errored row's saved judge answers are unusable, so its judges are always asked again, and a route that
    reads saved check output falls back to the task's own route when that output is incomplete."""
    if "@artifacts" in changed:
        return {"action": "rerun", "reason": "The saved work lacks the changed artifacts."}
    judges = set(options["judge_files"])
    # Only a workspace regrade can ask a live judge again, so a task with one falls back to nothing else.
    fallback = ({"fallback_kind": options["kind"]} if errored and options["kind"]
                and (options["kind"] == "workspace" or not options.get("live_judge")) else {})
    # A changed live judge can't be asked on saved output, so its rows take the route below.
    if named and not changed & set(options.get("live_judge") or ()):
        return {"action": "regrade", "kind": "evidence", "judge_required": bool(judges), **fallback}
    if judges and changed <= judges | {"@judge"}:
        if options.get("live_judge"):
            if options["kind"] == "workspace":
                return {"action": "regrade", "kind": "workspace", "judge_required": True}
            return {"action": "rerun", "reason": "The judge needs a live browser or chain."}
        return {"action": "regrade", "kind": "judge", "judge_required": True, **fallback}
    if options["kind"]:
        producer_changed = changed - judges - {"@judge", "tests/answer.py", "tests/hand-cases.json", "tests/reward.toml"}
        return {"action": "regrade", "kind": options["kind"],
                "judge_required": bool(judges and (errored or options["kind"] == "workspace"
                                                   or changed & (judges | {"@judge"}) or producer_changed))}
    return {"action": "rerun", "reason": "The changed checks cannot use a saved-input regrade."}


def decide_saved_row(row: dict, current: dict, policy, *, retry_judge_error=False, carried=False) -> dict:
    """Decide a saved row. `carried` says carry.json moved it from an old instruction or environment."""
    options = current.get("regrade", {})
    # A row moves onto the current hashes as it is, with no saved work, container, or judge, when carry.json
    # carries one of its hashes and its checks hash is current or carried too. Any other checks change
    # falls through to the normal regrade or rerun decision.
    carry = {"action": "regrade", "kind": "carry", "judge_required": False}
    checks = row.get("checks_hash")
    checks_held = bool(checks) and (
        checks == current["checks_hash"] or options.get("carry", {}).get("checks", {}).get(checks) == current["checks_hash"]
    )
    moved = checks_held and (carried or checks != current["checks_hash"])
    if moved and row.get("status") in {"passed", "failed"}:
        return carry
    named = checks in options.get("regrade_from", [])
    if row and any(row.get(key) != current[key] for key in ("instruction_hash", "environment_hash")):
        return {"action": "rerun", "reason": "The instruction or environment changed."}
    if row.get("status") in {"passed", "failed"}:
        if row.get("checks_hash") == current["checks_hash"]:
            return {"action": "keep"}
        # A provider safety stop has no agent work to regrade when checks change.
        if row.get("status") == "failed" and (row.get("refusal") or {}).get("source") == "provider":
            return carry
        return regrade_route(changed_inputs(row, current), options, named=named, errored=False)
    exception = row.get("error_kind")
    recovery = bool(retry_judge_error and row.get("judge") and exception in {
        "judge", "RewardFileNotFoundError", "RewardFileEmptyError", "VerifierOutputParseError"})
    # A verifier or judge error regrades from saved work when the checks change, and never becomes
    # an agent rerun: with no saved-work route it stays exhausted (ADR 0053).
    if row.get("status") == "error" and not recovery and exception in VERIFIER_ERRORS and checks and not checks_held:
        decision = regrade_route(changed_inputs(row, current), options, named=named, errored=True)
        return {**decision, "no_rerun": True} if decision["action"] == "regrade" else {"action": "exhausted"}
    if row and not recovery and (exception == "judge" or row.get("retry", -1) >= policy.max_retries
                or exception in (policy.exclude_exceptions or set())
                or policy.include_exceptions and exception not in policy.include_exceptions):
        return carry if moved else {"action": "exhausted"}
    return {"action": "retry", "recovery": recovery}


def plan(paths: list[Path], config: JobSettings, previous: list[dict], *, agents=None,
         models=None, modes=None, pillars=None, n_attempts=None, trial=None,
         skill_bundle: SkillBundle | None = None, retry_judge_error=False, saved_work: Path | None = None,
         regrades_only=False, redo: list[dict] | None = None, recheck=False) -> dict:
    if recheck and not regrades_only:
        raise ValueError("--recheck only works with the regrade command")
    if retry_judge_error and trial is None:
        raise ValueError("--retry-judge-error requires --trial with one task, agent, and mode")
    modes = modes or config.modes
    if set(modes) - set(config.modes):
        raise ValueError("Selected modes must be listed in the job config")
    if "skills" in modes and skill_bundle is None:
        skill_bundle = load_skill_bundle()
    for selected, available, label in [(agents, config.agents, "agent"), (models, config.models, "model"),
                                       (pillars, PILLARS, "pillar")]:
        if unknown := set(selected or ()) - set(available):
            raise ValueError(f"Unknown {label}: {', '.join(sorted(unknown))}")
    previous = [normalized_row(row) for row in previous]
    prior = {trial_identity(row): row for row in previous}
    carried: set[tuple] = set()
    redo = redo or []  # read_redo already resolved legacy IDs before checking for duplicates.
    redo_entries = {tuple(entry[key] for key in REDO_KEYS): entry for entry in redo}
    missing, exhausted, selected, deferred, candidates = [], [], [], [], []
    tasks = {path: task for path, task in lint_tasks(paths, config).items()
             if not pillars or task.config.metadata["pillar"] in pillars}
    if pillars and not tasks:
        raise ValueError(f"No selected tasks are in the selected pillars: {', '.join(sorted(set(pillars)))}")
    ids = {path.name for path in tasks}
    combinations = 0
    for path, declaration in tasks.items():
        task = _task_entry(path, declaration, config)
        task["regrade"] = regrade_options(path)
        if recheck and (task["regrade"]["kind"] in {"workspace", "contract"} or task["regrade"]["live_judge"]):
            raise ValueError(f"{path}: --recheck replays only the saved trajectory and verifier output, "
                             "and this task needs its saved workspace or a live chain or browser")
        # A row already on the current instruction and environment always wins over a carried old row.
        for row in carried_rows(previous, task):
            if trial_identity(row) not in prior:
                prior[trial_identity(row)] = row
                carried.add(trial_identity(row))
        judges = task_judges(path)
        missing_env = [name for name in task_host_variables(path) if not os.environ.get(name)]
        if missing_env:
            print(f"{path}: deferred trials because {', '.join(missing_env)} is unset.", file=sys.stderr, flush=True)
        for key, agent in config.agents.items():
            if agents and key not in agents or models and agent.model not in models:
                continue
            model = config.models[agent.model]
            for mode in modes:
                if mode not in task["modes"] or mode not in agent.modes:
                    continue
                combinations += 1
                for number in [trial] if trial is not None else range(1, (n_attempts or config.n_attempts) + 1):
                    metadata = {"task_id": task["id"], "task_hash": task["hash"],
                                **{key: task[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs")},
                                "skills_hash": skill_bundle.hash if mode == "skills" else None,
                                "harness": None if mode == "model-only" else agent.harness, "model": model.name, "effort": model.effort,
                                "mode": mode, "trial": number}
                    identity = trial_identity(metadata)
                    if identity in selected:
                        raise ValueError("Selected agent settings produce duplicate trial identities")
                    selected.append(identity)
                    row = prior.get(identity, {})
                    retry = row.get("retry", -1)
                    checks_changed = bool(row and row.get("checks_hash") != task["checks_hash"])
                    decision = decide_saved_row(row, task, config.retry, retry_judge_error=retry_judge_error,
                                                carried=identity in carried)
                    entry = redo_entries.get(tuple(metadata[key] for key in REDO_KEYS))
                    redone = bool(entry and row and row.get("completed_at") == entry["completed_at"])
                    if redone:
                        decision = {"action": "rerun", "reason": f"On the redo list: {entry['reason']}"}
                    if recheck:
                        # A local screen decides saved passes and fails again with the current checks.
                        if (row.get("status") not in {"passed", "failed"} or len(row.get("no_answer") or []) == 2
                                or (row.get("refusal") or {}).get("source") == "provider"):
                            continue
                        decision = {"action": "regrade", "kind": "recheck", "judge_required": bool(judges)}
                    if decision["action"] == "keep":
                        continue
                    if decision["action"] == "exhausted":
                        exhausted.append(row)
                        continue
                    judge = config.judge.identity() if judges else None
                    item = {**metadata, "task_path": str(path.resolve()), "pillar": task["pillar"], "answer": task["answer"],
                            "agent_key": key, "harness_version": agent.version, "harbor_version": config.harbor_version,
                            "paid_by": agent.paid_by,
                            "judge": judge, "judge_paid_by": config.judge.paid_by if judge else None}
                    # A redo row must replace the saved row it redoes.
                    item["checks_generation"] = row.get("checks_generation", 0) + int(checks_changed or redone)
                    judge_calls = sum(j.judge.samples * (len(j.criterion) + 1
                                      if j.judge.mode == "individual" else 1) for j in judges.values())
                    judge_reserve = config.judge.cost_limit_usd * judge_calls * 3 if config.judge.paid_by == "api_key" else 0.0
                    reserve = agent.cost_limit_usd if agent.paid_by == "api_key" else 0.0
                    if decision["action"] in {"regrade", "rerun"}:
                        rerun = {**item, "retry": 0, "remaining_executions": config.retry.max_retries + 1,
                                 "agent_reserve_usd": reserve, "judge_reserve_usd": judge_reserve,
                                 "worst_case_usd": (reserve + judge_reserve) * (config.retry.max_retries + 1)}
                        if decision["action"] == "regrade":
                            if decision["kind"] == "workspace" and missing_env:
                                deferred.append({**item, "missing_env": missing_env})
                                continue
                            candidates.append({**item, "kind": decision["kind"], "judge_required": decision["judge_required"],
                                               "fallback_kind": decision.get("fallback_kind"),
                                               "no_rerun": bool(decision.get("no_rerun")),
                                               "source_row": row, "retry": row["retry"], "rerun": rerun,
                                               "worst_case_usd": judge_reserve if decision["judge_required"] else 0.0})
                        elif missing_env:
                            deferred.append({**item, "missing_env": missing_env})
                        else:
                            missing.append({**rerun, "rerun_reason": decision["reason"]})
                        continue
                    recovery = decision["recovery"]
                    if missing_env:
                        deferred.append({**item, "missing_env": missing_env})
                        continue
                    remaining = 1 if recovery else config.retry.max_retries - retry
                    missing.append({**item, "retry": retry + 1, "remaining_executions": remaining,
                                    "agent_reserve_usd": reserve, "judge_reserve_usd": judge_reserve,
                                    "worst_case_usd": (reserve + judge_reserve) * remaining})
    if not selected:
        raise ValueError("No tasks declare a selected mode and agent")
    if trial is not None and combinations != 1:
        raise ValueError("--trial requires exactly one task, agent, and mode")
    deferred_ids = {trial_identity(row) for row in deferred}
    regrades, unavailable, pending = prepare_regrades(candidates, saved_work or Path("results/saved-work"))
    if recheck and (unavailable or pending):
        raise ValueError("--recheck cannot fetch the saved work of: " + "; ".join(
            f"{item['task_id']} {item['model']} {item['mode']} trial {item['trial']} "
            f"({item.get('rerun_reason') or item.get('defer_reason')})" for item in [*unavailable, *pending]))
    ready = []
    for item in regrades:
        if item["kind"] == "workspace":
            absent = [name for name in task_host_variables(Path(item["task_path"])) if not os.environ.get(name)]
            if absent:
                deferred.append({**item, "missing_env": absent})
                deferred_ids.add(trial_identity(item))
                continue
        ready.append(item)
    regrades = ready
    deferred.extend(pending)
    deferred_ids.update(trial_identity(item) for item in pending)
    for item in unavailable:
        if item.get("no_rerun"):
            exhausted.append(item["source_row"])
            continue
        path = Path(item["task_path"])
        absent = [name for name in task_host_variables(path) if not os.environ.get(name)]
        if absent:
            deferred.append({**item["rerun"], "missing_env": absent, "rerun_reason": item["rerun_reason"]})
            deferred_ids.add(trial_identity(item))
        else:
            missing.append({**item["rerun"], "rerun_reason": item["rerun_reason"]})
    if regrades_only:
        missing, selected = [], [trial_identity(item) for item in regrades]
    # An entry whose completed_at no saved row has was mistyped, or its trial was already redone.
    saved = {(tuple(row.get(key) for key in REDO_KEYS), row.get("completed_at")) for row in previous}
    unmatched = [entry for entry in redo if entry["task_id"] in ids
                 and (tuple(entry[key] for key in REDO_KEYS), entry["completed_at"]) not in saved]
    return {"missing": missing, "redo_unmatched": unmatched, "missing_trials": len(missing), "exhausted_errors": exhausted, "deferred": deferred,
            "regrades": regrades, "regrade_trials": len(regrades),
            "worst_case_usd": round(sum(row["worst_case_usd"] for row in [*missing, *regrades]), 8),
            "selected": [identity for identity in selected if identity not in deferred_ids]}


def budget_check(report: dict, budget: float | None, *, required=False) -> dict:
    if budget is not None and (not math.isfinite(budget) or budget < 0):
        raise ValueError("Budget must be a finite, nonnegative USD amount")
    if required and (report["missing"] or report.get("regrades")) and budget is None:
        raise ValueError("A trial requires --budget before Harbor starts")
    report.update(budget_usd=budget, within_budget=budget is None or report["worst_case_usd"] <= budget)
    return report


async def run(report: dict, config: JobSettings, output: Path, previous: list[dict], *,
              skill_bundle: SkillBundle | None = None,
              publication_secrets: dict[str, set[bytes]] | None = None) -> bool:
    if not report["within_budget"]:
        raise ValueError("Budget exceeded; no trials started")
    secrets = publication_secrets if publication_secrets is not None else secret_values(
        config, [Path(item["task_path"]) for item in [*report["missing"], *report.get("regrades", [])]])
    skills_path = None
    if any(item["mode"] == "skills" for item in report["missing"]):
        skill_bundle = skill_bundle if skill_bundle is not None else load_skill_bundle()
        if any(item["skills_hash"] != skill_bundle.hash for item in report["missing"] if item["mode"] == "skills"):
            raise ValueError("The skill bundle differs from the plan; plan the trials again")
        skills_path = (output / "skills" / skill_bundle.hash).resolve()
        skill_bundle.write_to(skills_path)
    for item in [*report["missing"], *report.get("regrades", [])]:
        path = Path(item["task_path"])
        current = task_entry(path, config)
        if (current["hash"] != item["task_hash"] or any(current[key] != item[key]
                for key in ("instruction_hash", "environment_hash", "checks_hash"))):
            raise ValueError("The task differs from the plan; plan the trials again")
        if item["judge"] and item.get("judge_required", True):
            check_judge_key(config.judge)
        if item.get("kind") == "workspace":
            missing = [name for name in task_host_variables(path) if not os.environ.get(name)]
            if missing:
                raise ValueError(f"{path}: missing {', '.join(missing)}")
    prepared = []
    for item in report["missing"]:
        path = Path(item["task_path"])
        missing = [name for name in task_host_variables(path) if not os.environ.get(name)]
        if missing:
            raise ValueError(f"{path}: missing {', '.join(missing)}")
        agent = config.agents[item["agent_key"]]
        model = config.models[agent.model]
        check_credentials(agent, item["agent_key"])
        harbor = harbor_agent(agent, model)
        options = AgentFactory.get_agent_class_from_config(harbor).options_model
        fields = options.model_fields if options is not None else {}
        if model.effort is not None:
            # A row records this effort, so an agent that cannot take it must fail: Harbor raises ValueError.
            harbor.kwargs["reasoning_effort"] = model.effort
        if agent.paid_by == "api_key" and "max_budget_usd" in fields:
            harbor.kwargs["max_budget_usd"] = str(agent.cost_limit_usd)
        if item["mode"] == "skills":
            harbor.skills = [str(skills_path)]
        prepared.append((item, harbor))
    regrades = report.get("regrades", [])
    rows = run_regrades([item for item in regrades if item["kind"] != "workspace"], config, output, previous, secrets)
    for item in regrades:
        if item["kind"] == "workspace":
            harbor = AgentConfig(import_path="ethevals.saved_agent:SavedWorkAgent", kwargs={"trial": item["saved_work"]["trial"]})
            rows = await run_trial(item, harbor, config, output, secrets, rows)
    for item, harbor in prepared:
        for no_answer_try in range(2):
            rows = await run_trial(item, harbor, config, output, secrets, rows)
            row = next((row for row in recover_rows(output) if trial_identity(row) == trial_identity(item)
                        and row["retry"] == item["retry"]
                        and row.get("checks_generation", 0) == item["checks_generation"]), None)
            if no_answer_try or row is None or row.get("error_kind") != "no_answer":
                break
            item = {**item, "no_answer": row["no_answer"]}
    selected = {tuple(identity) for identity in report["selected"]}
    observed = {trial_identity(row): row for row in rows if trial_identity(row) in selected}
    # A carried error with no retry left is moved over on purpose, so it is no failure of this run.
    carried = {trial_identity(item) for item in regrades if item["kind"] == "carry"}
    return (len(observed) == len(selected)
            and all(row["status"] != "error" for identity, row in observed.items() if identity not in carried)
            and all(observed[trial_identity(item)]["checks_hash"] == item["checks_hash"] for item in report.get("regrades", [])))


async def run_trial(item, harbor, config, output, secrets, rows):
    try:
        name = hashlib.sha256(json.dumps([item, harbor.model_dump(mode="json")], sort_keys=True).encode()).hexdigest()[:24]
        destination = output / "jobs" / name
        destination.mkdir(parents=True, exist_ok=True)
        remember_secrets(destination, secrets)
        write_whole(destination / "board.json", json.dumps(item, indent=2) + "\n", output)
        if item.get("kind") == "workspace":
            write_whole(destination / "regrade.json", json.dumps([item], indent=2) + "\n", output)
        config_path = destination / "config.json"
        legacy_docker = False
        if config_path.exists():
            try:
                saved = JobConfig.model_validate_json(config_path.read_text())
                legacy_docker = saved.environment.import_path is None
            except ValidationError:
                if (any(child.is_dir() for child in destination.iterdir())
                        or (destination / "lock.json").exists() or (destination / "result.json").exists()):
                    raise ValueError(f"{config_path}: unreadable config beside started trials; preserve the saved job")
                config_path.unlink()
        # Harbor records over SSH, which its Docker environment refuses for a Compose task
        # (harbor/environments/docker/docker.py, capabilities). Model only trials and saved-work regrades have no agent work.
        # Harbor also refuses SSH under egress control (a network mode other than public) and in Windows containers;
        # no task uses either today.
        compose = (Path(item["task_path"]) / "environment" / "docker-compose.yaml").exists()
        replay = item.get("kind") == "workspace"
        record = config.record and item["mode"] != "model-only" and not replay and not compose
        # Leave workspace regrades on the built-in provider. Harbor also checks
        # the saved provider on resume, so keep it for older jobs.
        environment = {"type": "docker", "record": record}
        if not (record or compose or replay or legacy_docker):
            environment = {"import_path": TRIAL_DOCKER}
        job = await Job.create(JobConfig(
            job_name=name, jobs_dir=output / "jobs", n_concurrent_trials=1, quiet=True,
            agents=[harbor], tasks=[{"path": item["task_path"]}],
            verifier={"env": config.judge.environment() if item["judge"] else {}},
            environment=environment,
        ))
        await job.run()
        if not replay:
            # The label must be in the trial folder before the publication check fingerprints it.
            classify_job_folder(destination, item, secrets=secrets)
    finally:
        check_output(output, secrets, require_inventory=True)
        rows = fold_rows(rows, recover_rows(output))
        write_rows(output / "rows.jsonl", rows)
    return rows
