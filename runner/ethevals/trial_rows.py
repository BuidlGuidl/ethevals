"""Build board rows from Harbor's saved trials."""
import json
import logging
import math
from pathlib import Path
import re

from harbor.models.trial.result import TrialResult
from harbor.models.job.lock import TaskLock

from .checks import JUDGE_KINDS, JudgeError, read_details, read_reward, recorded_errors
from .no_answer import PROVIDER_REFUSALS, blocked_by_provider, no_answer, provider_refusal
from .refusals import row_refusal
from .repo_lookup import repo_lookups
from .reroutes import rerouted_models
from .task_hashes import current_names, task_slug
from .saved_work import trajectory_url as saved_trajectory_url

SCHEMA_VERSION = 8


def normalized_row(row: dict) -> dict:
    row = current_names(row)
    return {**row, "task_id": task_slug(row["task_id"])} if "/" in row["task_id"] else row


def trial_identity(row: dict) -> tuple:
    row = current_names(row)
    return (task_slug(row["task_id"]),) + tuple(
        row.get(key) for key in ("instruction_hash", "environment_hash", "skills_hash", "harness", "model", "effort", "mode", "trial"))


def verdict(rewards: dict, checks: dict, history: list, kind=None, reason=None) -> dict:
    if not reason and len(history) == 2:
        rewards = {"reward": 0.0}
        checks = {"no_answer": {"passed": False, "reason": "No answer twice."}}
    return {"status": "error" if reason else "passed" if rewards.get("reward") == 1 else "failed",
            "rewards": rewards, "checks": checks, "error_kind": kind,
            "error_reason": " ".join(reason.split()) if reason else None, "no_answer": history}


def missing_reward_reason(verifier: Path, details: list[dict] | None) -> tuple[bool, str] | None:
    """When the verifier removed reward.json, the concrete reason it recorded, and whether a judge caused it
    (ADR 0053). Judge errors in reward-details.json come first, since judge-error.txt may be older."""
    judge_errors, check_errors = [], []
    for detail in details or []:
        if isinstance(detail, dict):
            (judge_errors if detail.get("kind") in JUDGE_KINDS else check_errors).extend(recorded_errors(detail))
    judge_error = verifier / "judge-error.txt"
    note = " ".join(judge_error.read_text(errors="replace").split()) if judge_error.is_file() else ""
    if judge_errors or note:
        return True, "; ".join(judge_errors) or note
    return (False, "; ".join(check_errors)) if check_errors else None


def task_shape(folder: Path, metadata: dict) -> tuple[str, bool]:
    """The task's pillar and whether it is an answer task, read from the trial's board.json.

    An older board.json lacks both; its task path or legacy ID names the pillar folder, and only Concepts tasks were answer tasks.
    """
    if "answer" in metadata:
        return metadata.get("pillar") or "", bool(metadata["answer"])
    pillar = Path(metadata.get("task_path") or metadata["task_id"]).parent.name
    if not pillar:
        raise ValueError(f"{folder}: a bare task ID requires task_path to identify the pillar")
    return pillar, pillar == "concepts"


def step_costs(trajectory: Path) -> float | None:
    """The sum of Harbor's own cost for each step in a Claude Code trial's ATIF trajectory.

    None unless every step that used tokens has a valid cost, so a partial sum never passes for the total.
    Claude Code's subagent steps sit among the others. A trajectory that nests or links subagents returns None,
    since these steps would leave their usage out. So does a missing or damaged trajectory.
    Calls that Claude Code made outside the recorded steps are left out.

    TODO(harbor-upstream): remove this function, its call in results_row, and its tests once Harbor fixes the bug
    below and job.yaml's harbor_version has the fix. Seen in Harbor 0.28.0 through 0.32.0.
    When Claude Code does not know a model's price, its result says `costBasis: "unknown"`, and claude_code.py's
    _resolve_total_cost prices the session again through _flat_model_cost. That returns None for any rate with an
    `_above_` variant. Every Claude model in job.yaml has `cache_creation_input_token_cost_above_1hr`, so such a trial gets
    no total once it writes to the cache, and Harbor drops the complete step_estimate it had already made.
    """
    try:
        data = json.loads(trajectory.read_text())
        if data.get("subagent_trajectories"):
            return None
        costs = []
        for step in data["steps"]:
            if any(result.get("subagent_trajectory_ref") for result in (step.get("observation") or {}).get("results") or []):
                return None
            metrics = step.get("metrics") or {}
            if (metrics.get("prompt_tokens") or 0) > 0 or (metrics.get("completion_tokens") or 0) > 0:
                costs.append(metrics.get("cost_usd"))
        if not costs or not all(type(cost) in (int, float) and math.isfinite(cost) and cost >= 0 for cost in costs):
            return None
        total = sum(costs)
        return total if math.isfinite(total) else None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return None


def results_row(folder: Path, metadata: dict, *, trajectory_url: str | None = None) -> dict:
    metadata = current_names(metadata)
    lock = TaskLock.model_validate(json.loads((folder / "lock.json").read_text())["task"])
    if lock.digest != metadata["task_hash"]:
        raise ValueError(f"{folder / 'lock.json'}: task digest differs from the plan")
    result = TrialResult.model_validate_json((folder / "result.json").read_text())
    error = result.exception_info
    if error and blocked_by_provider(error.exception_message):  # HACK until Harbor recognizes the event; see no_answer.py
        error = error.model_copy(update={"exception_type": "AgentSafetyRefusalError"})
    timed_out = error is not None and error.exception_type == "AgentTimeoutError"
    timeout = re.fullmatch(r"(?:Agent|Verifier) execution timed out after ([0-9.eE+-]+) seconds", error.exception_message) if (
        error and error.exception_type in {"AgentTimeoutError", "VerifierTimeoutError"}) else None
    reason = error.exception_message if error and not timed_out else None
    kind = error.exception_type if reason else None
    rewards, checks = {}, {}
    judge = metadata.get("judge")
    judge_cost, judge_paid_by = (None if judge else 0.0), metadata.get("judge_paid_by")
    details = None
    try:
        details = read_details(folder / "verifier")
        judges = [detail for detail in details if detail.get("kind") in JUDGE_KINDS]
        if judge:
            costs = [detail.get("usage", {}).get("cost_usd") for detail in judges]
            judge_cost = (0.0 if judge_paid_by == "free" else
                          sum(costs) if costs and all(type(cost) in (int, float) for cost in costs) else None)
        rewards, checks = read_reward(folder / "verifier", details=details, judge=judge)
    except JudgeError as exc:
        rewards, checks = exc.rewards, exc.checks
        if not reason or kind in PROVIDER_REFUSALS:
            kind, reason = "judge", str(exc)
    except ValueError as exc:
        if kind == "RewardFileNotFoundError" and not (folder / "verifier/reward.json").is_file():
            # Only a judge error changes the kind; any other error keeps Harbor's, so the retry policy still applies.
            if recorded := missing_reward_reason(folder / "verifier", details):
                by_judge, reason = recorded
                kind = "judge" if by_judge else kind
        elif not reason or (kind in PROVIDER_REFUSALS and (folder / "verifier/reward.json").is_file()):
            kind, reason = (error.exception_type if error and error.exception_type not in PROVIDER_REFUSALS else "verification"), str(exc)
    if result.finished_at is None:
        kind, reason = "execution", "The trial did not finish."
    # Harbor records the harness, or the Model only runner, as its agent.
    if result.agent_info.version != metadata["harness_version"]:
        kind, reason = "harness_version", f"Expected version {metadata['harness_version']}; Harbor ran {result.agent_info.version}."
    if not reason or kind in PROVIDER_REFUSALS and result.verifier_result is not None:
        saved = result.verifier_result.rewards if result.verifier_result else None
        if saved != rewards:
            kind, reason = (error.exception_type if error and error.exception_type not in PROVIDER_REFUSALS else "verification"), "Harbor's saved rewards differ from reward.json."
    n_input, _, n_output, cost = result.compute_token_cost_totals()
    trajectory = folder / "agent/trajectory.json"
    if metadata["paid_by"] == "free":
        cost = 0.0
    elif cost is None and metadata["harness"] == "claude-code":
        cost = step_costs(trajectory)  # TODO(harbor-upstream): see step_costs.
    elapsed = (result.finished_at - result.started_at).total_seconds() if result.finished_at and result.started_at else None
    execution = result.agent_execution
    working = (execution.finished_at - execution.started_at).total_seconds() if execution and execution.finished_at and execution.started_at else None
    history = [entry for entry in metadata.get("no_answer", []) if entry.get("kind") == "empty"]
    _, answer = task_shape(folder, metadata)
    exception = error.exception_type if error else None
    # A provider refusal is a finished fail with no second try (ADR 0049). Its checks stay as recorded.
    provider_stop = provider_refusal(folder, exception)
    if provider_stop and result.finished_at is not None and (not reason or kind in PROVIDER_REFUSALS):
        kind, reason = None, None
        rewards = rewards or {"reward": 0.0}
    else:
        provider_stop = None
        unanswered = no_answer(folder, answer, exception)
        if unanswered and result.finished_at is not None and (not reason or kind in PROVIDER_REFUSALS):
            history.append(unanswered)
            if len(history) == 2:
                kind, reason = None, None
            else:
                kind, reason = "no_answer", "No answer; the second try did not finish."
    row_verdict = verdict(rewards, checks, history, kind, reason)
    refusal = row_refusal(folder, row_verdict["status"], provider_stop)
    return {
        "schema_version": SCHEMA_VERSION,
        "task_id": task_slug(metadata["task_id"]),
        "checks_generation": metadata.get("checks_generation", 0),
        **{key: metadata[key] for key in ("instruction_hash", "environment_hash", "checks_hash", "checks_inputs")},
        **{key: metadata[key] for key in (
            "task_hash", "skills_hash", "harness", "model", "effort", "mode", "trial", "retry",
            "paid_by", "harness_version", "harbor_version")},
        "completed_at": result.finished_at.isoformat() if result.finished_at else None,
        **row_verdict,
        **({"refusal": refusal} if refusal is not None else {}),
        "limit": {"type": "time", "limit": float(timeout[1]), "reason": error.exception_message} if timeout else None,
        "total_tokens": (n_input or 0) + (n_output or 0),
        "model_cost_usd": cost, "judge_cost_usd": judge_cost, "judge": judge, "judge_paid_by": judge_paid_by,
        "cost_source": "free" if metadata["paid_by"] == "free" else "harbor" if cost is not None else "unavailable",
        "total_seconds": elapsed, "working_seconds": working,
        "rerouted_to": rerouted_models(trajectory, metadata["model"]),
        "repo_lookup": repo_lookups(trajectory),
        "trajectory_file": str(trajectory.resolve()) if trajectory.is_file() else None,
        "trajectory_url": trajectory_url or (f"/trajectories/{result.id}.json" if trajectory.is_file() else None),
        "verifier_files": str((folder / "verifier").resolve()),
    }


def recover_regrades(output: Path) -> list[dict]:
    rows = []
    for metadata in sorted((output / "jobs").glob("*/regrade.json")):
        receipt = metadata.parent / "publication-check.json"
        if receipt.is_file() and json.loads(receipt.read_text()).get("withheld"):
            continue
        for index, item in enumerate(json.loads(metadata.read_text())):
            folder = (next(metadata.parent.glob("*/result.json"), metadata.parent / "0/result.json").parent
                      if item["kind"] == "workspace" else metadata.parent / str(index))
            error_file = folder / "regrade-error.json"
            finished = folder / "regrade-finished.json"
            result = folder / "result.json"
            if not finished.is_file() and not (result.is_file() and json.loads(result.read_text()).get("finished_at")):
                continue
            old = normalized_row(item["source_row"])
            if error_file.is_file():
                continue
            if item["kind"] == "carry":
                # The saved verdict, history, retry count, flags, and published links stay as they are.
                rows.append({**old, **{key: item[key] for key in (
                    "instruction_hash", "environment_hash", "checks_hash", "checks_inputs", "checks_generation")},
                             "regraded_at": json.loads(finished.read_text())})
                continue
            checked_at = (json.loads(finished.read_text()) if finished.is_file() else
                          json.loads((folder / "result.json").read_text()).get("finished_at"))
            try:
                details = read_details(folder / "verifier")
                rewards, checks = read_reward(folder / "verifier", details=details, judge=item["judge"])
                if result.is_file():
                    record = json.loads(result.read_text())
                    exception = record.get("exception_info")
                    if exception and exception["exception_type"] != "AgentTimeoutError":
                        raise ValueError(exception["exception_message"])
                    if record.get("verifier_result", {}).get("rewards") != rewards:
                        raise ValueError("Harbor's saved rewards differ from reward.json.")
            except ValueError:
                continue
            judge_costs = [detail.get("usage", {}).get("cost_usd") for detail in details
                           if detail.get("kind") in JUDGE_KINDS]
            row = {**old, **{key: item[key] for key in ("checks_hash", "checks_inputs", "checks_generation")},
                   **verdict(rewards, checks, old.get("no_answer", [])),
                   "verifier_files": str((folder / "verifier").resolve()), "verifier_url": None,
                   "trajectory_file": str((folder / "agent/trajectory.json").resolve()),
                   "trajectory_download_url": saved_trajectory_url(old),
                   "regraded_at": checked_at,
                   "judge": item["judge"], "judge_paid_by": item["judge_paid_by"]}
            row["retry"] = item["retry"]
            # A verifier time limit belonged to the failed check run, which the regrade replaced.
            if old.get("error_kind") == "VerifierTimeoutError":
                row["limit"] = None
            if row["status"] == "passed" and row.pop("refusal", None) is not None:
                logging.getLogger(__name__).warning("%s trial %s: a regrade passed it, so it keeps no refusal record",
                                                    row["task_id"], row["trial"])
            if item["judge_required"]:
                row["judge_cost_usd"] = (0.0 if item["judge_paid_by"] == "free" else
                                         sum(judge_costs) if judge_costs and all(type(c) in (int, float) for c in judge_costs) else None)
            rows.append(row)
    return rows


def read_rows(path: Path) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()] if path.exists() else []
    from .stamp_rows import stamp_rows
    current = [current_names(row) for row in rows if row.get("schema_version") == SCHEMA_VERSION]
    return stamp_rows(current, Path.cwd())


def fold_rows(*groups: list[dict]) -> list[dict]:
    latest = {}
    for group in groups:
        for row in group:
            row = current_names(row)
            identity = trial_identity(row)
            old = latest.get(identity)
            url, old_url = row.get("trajectory_url") or "", (old or {}).get("trajectory_url") or ""
            if old is None or (row.get("checks_generation", 0), row["retry"], row.get("regraded_at") or row.get("completed_at") or "", url.startswith("https://"), url.startswith("https://hub.harborframework.com/jobs/")) > (
                old.get("checks_generation", 0), old["retry"], old.get("regraded_at") or old.get("completed_at") or "", old_url.startswith("https://"), old_url.startswith("https://hub.harborframework.com/jobs/")):
                latest[identity] = row
    # Sort by the recorded ID so publishing a new trial leaves historical rows in place.
    return sorted(latest.values(), key=lambda row: (row["task_id"], *(str(value or "") for value in trial_identity(row)[1:-1]), row["trial"]))


def recover_rows(output: Path) -> list[dict]:
    rows = []
    from .hub import trial_url
    from .secret_check import RECEIPT
    for receipt in sorted((output / "jobs").glob(f"*/{RECEIPT}")):
        if (receipt.parent / "regrade.json").is_file() or json.loads(receipt.read_text()).get("regrade"):
            continue
        withheld = json.loads(receipt.read_text()).get("withheld")
        if withheld:
            rows.extend(json.loads(receipt.read_text()).get("withheld_rows", [withheld]))
    for board_path in sorted((output / "jobs").glob("*/board.json")):
        if (board_path.parent / "regrade.json").is_file():
            continue
        receipt = board_path.parent / RECEIPT
        if receipt.is_file() and json.loads(receipt.read_text()).get("withheld"):
            continue
        metadata = json.loads(board_path.read_text())
        for result in sorted(board_path.parent.glob("*/result.json")):
            try:
                row = results_row(result.parent, metadata, trajectory_url=trial_url(result.parent))
            except (ValueError, OSError, KeyError) as error:
                logging.getLogger(__name__).warning("Skipping unreadable trial %s: %s", result, error)
                continue
            rows.append(row)
    return fold_rows(rows, recover_regrades(output))


def previous_rows(output: Path, rows_file: Path) -> list[dict]:
    return fold_rows(read_rows(rows_file), read_rows(output / "rows.jsonl"), recover_rows(output))


def write_rows(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text("".join(json.dumps(row, sort_keys=True) + "\n" for row in rows))
    temporary.replace(path)
