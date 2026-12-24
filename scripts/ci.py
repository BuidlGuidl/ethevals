"""Local entry points for the workflows. Remote writes require --publish."""
import argparse
import asyncio
import base64
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from ethevals.cli import main as ethevals, parse_args
from ethevals.job_config import load_job
from ethevals.jobs import budget_check, run
from ethevals.hf import DEFAULT_REPO, write_hf
from ethevals.images.tag import BUILD_INPUTS, image_tag
from ethevals.publish import publish_logs
from ethevals.secret_check import RECEIPT, check_output, require_checked, secret_values, stage_artifact
from ethevals.task_hashes import current_names
from ethevals.trial_rows import SCHEMA_VERSION, fold_rows, previous_rows, read_rows, write_rows, recover_rows, trial_identity

BASE_BRANCH = "main"
RESULTS_BRANCH = "ci/results"
# results.yml has one trial CI job for each subscription, which limits how many of its trials execute at once.
# A new subscription needs its name here and, in results.yml, a trial CI job like codex-trials, the plan CI job's
# two outputs for it, and a place in publish's needs.
SUBSCRIPTION_JOBS = ("claude-code", "codex")
# The plan options that a manual CI run can set through a workflow input.
FILTERS = ("modes", "models", "pillars", "n-attempts")
# A re-run of a trial CI job executes a recorded error again only when its kind is listed here. In each, the trial
# was stopped short of an outcome: a refused sign-in, a usage limit, a crashed agent, an agent that could not be
# set up, a cancelled trial, or a trial that did not finish (ADR 0043). Every other recorded error stays as recorded.
RERUNNABLE_ERRORS = (
    "AgentAuthenticationError",
    "ApiUsageLimitError",
    "NonZeroAgentExitCodeError",
    "AgentSetupTimeoutError",
    "CancelledError",
    "execution",
)


def command(*args, **kwargs):
    return subprocess.run(list(map(str, args)), check=True, text=kwargs.pop("text", True), **kwargs)


def stored_file(ref, path):
    result = subprocess.run(["git", "show", f"{ref}:{path}"], capture_output=True, text=True)
    if result.returncode:
        return None
    return result.stdout


def result_record(own_rows=()):
    from ethevals.stamp_rows import stamp_rows
    rows = []
    for ref in (f"refs/remotes/origin/{BASE_BRANCH}", f"refs/remotes/origin/{RESULTS_BRANCH}"):
        content = stored_file(ref, "results/rows.jsonl") or ""
        stored = stamp_rows([json.loads(line) for line in content.splitlines() if line.strip()], Path.cwd())
        # fold_rows compares slugs but keeps the recorded IDs for republication.
        rows = fold_rows(rows, [row for row in stored if row.get("schema_version") == SCHEMA_VERSION])
    return fold_rows(rows, own_rows)


def restore_results(rows):
    """Read rows from the pending results PR without executing that branch's code."""
    write_rows(rows, result_record())


def filter_options(filters):
    """Turn a manual CI run's text inputs, such as `modes=skills`, into the planner's options.

    A blank input adds nothing, so the options before it stand. Any other text must name something: a filter that
    selects nothing would plan every trial. A value is only ever a number or a list of names, never an option.
    """
    options = []
    for text in filters:
        name, equals, value = text.partition("=")
        if not equals or name not in FILTERS:
            raise ValueError(f"--filter takes NAME=VALUE with a name from {', '.join(FILTERS)}, not {text!r}")
        value = value.strip()
        if not value:
            continue
        if name == "n-attempts":
            if not re.fullmatch(r"[1-9][0-9]*", value):
                raise ValueError(f"The n-attempts filter takes one positive whole number, not {value!r}")
            values = [value]
        else:
            values = value.replace(",", " ").split()
            if not values:
                raise ValueError(f"The {name} filter has no names in {value!r}; leave it blank to change nothing")
            for item in values:
                if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", item):
                    raise ValueError(f"The {name} filter takes names separated by commas or spaces; {item} is not a name")
        options += [f"--{name}", *values]
    return options


def plan_trials(args, run_args):
    argv = ["plan", *run_args, "--output", str(args.output)]
    _, options = parse_args(argv)
    if args.output.exists():
        raise ValueError("Use a fresh output directory for each CI run")
    args.output.mkdir(parents=True)
    rows = args.output / "rows.jsonl"
    if args.restore_results:
        restore_results(rows)
    else:
        write_rows(rows, read_rows(options.rows))
    config = load_job(options.config)
    # Only a plan for the workflow needs a trial CI job per subscription. A local plan's trials execute by index.
    without_job = sorted({agent.harness for agent in config.agents.values() if agent.paid_by == "plan"} - set(SUBSCRIPTION_JOBS))
    if args.github_output and without_job:
        raise ValueError(f"SUBSCRIPTION_JOBS does not name the {', '.join(without_job)} subscription. A subscription needs a trial CI job "
                         "in results.yml like codex-trials, with the plan CI job's two outputs for it and a place in publish's needs")
    (args.output / "config.json").write_text(config.model_dump_json() + "\n")
    captured = io.StringIO()
    with redirect_stdout(captured):
        status = ethevals([*argv, "--rows", str(rows)])
    print(captured.getvalue(), end="")
    report = json.loads(captured.getvalue())
    for row in report["missing"]:
        if row.get("rerun_reason"):
            print(f"Rerun {row['task_id']}, {row['model']}, {row['mode']}, trial {row['trial']}: {row['rerun_reason']}", file=sys.stderr)
    for entry in report.get("redo_unmatched", []):
        print(f"Redo entry matched no saved row: {entry['task_id']}, {entry['model']}, {entry['mode']}, "
              f"trial {entry['trial']}, {entry['completed_at']}. It is mistyped or already redone.", file=sys.stderr)
    deferred_regrades = 0
    for row in report.get("deferred", []):
        if row.get("defer_reason"):
            deferred_regrades += 1
            print(f"Deferred regrade {row['task_id']}, {row['model']}, trial {row['trial']}: {row['defer_reason']}", file=sys.stderr)
    (args.output / "plan.json").write_text(json.dumps(report, indent=2) + "\n")
    # A zero CI budget disables even subscription-paid trials whose API reserve is zero.
    scheduled, api_matrix, model_only_jobs = [], [], {}
    subscription_matrices = {name: [] for name in SUBSCRIPTION_JOBS}
    regrades, regrade_matrix, asset_count = [], [], 0
    if report["within_budget"] and options.budget and options.budget > 0:
        batches = {}
        for row in report.get("regrades", []):
            key = (row["task_id"], row["kind"], row["judge_required"])
            if row["kind"] == "workspace":
                key += (trial_identity(row),)
            batches.setdefault(key, []).append(row)
        for key, batch in batches.items():
            task_id, kind, judge_required = key[:3]
            assets = len(batch) * (2 if kind in {"contract", "workspace"} else 0 if kind == "carry" else 1)
            if len(regrades) == 256 or asset_count + assets > 1000:
                limit = "jobs" if len(regrades) == 256 else "assets"
                print(f"Deferred regrade batch {task_id}: {len(batch)} rows; {limit} limit.", file=sys.stderr)
                deferred_regrades += len(batch)
                continue
            items = []
            for row in batch:
                items.append({**row, "task_path": os.path.relpath(row["task_path"]),
                              "saved_work": {key: os.path.relpath(value, args.output) for key, value in row["saved_work"].items()}})
            index = len(regrades)
            regrades.append({"missing": [], "missing_trials": 0, "regrades": items,
                             "selected": [trial_identity(row) for row in batch],
                             "worst_case_usd": sum(row["worst_case_usd"] for row in batch)})
            regrade_matrix.append({"index": index, "task_id": task_id, "judge": judge_required,
                                   **({"workspace": True} if kind == "workspace" else {})})
            asset_count += assets
        for row in report["missing"]:
            item = {**row, "task_path": os.path.relpath(row["task_path"])}
            # A model-only trial is one API call, shorter than a job's setup, so one job runs all of a model's model-only trials.
            if row["mode"] == "model-only" and row["agent_key"] in model_only_jobs:
                if asset_count + 3 > 1000:
                    continue
                batch = scheduled[model_only_jobs[row["agent_key"]]]
                batch["missing"].append(item)
                batch["selected"].append(trial_identity(row))
                batch["missing_trials"] += 1
                batch["worst_case_usd"] += row["worst_case_usd"]
                asset_count += 3
                continue
            if len(scheduled) + len(regrades) == 256 or asset_count + 3 > 1000:
                continue
            index = len(scheduled)
            scheduled.append({"missing": [item], "selected": [trial_identity(row)],
                              "missing_trials": 1, "worst_case_usd": row["worst_case_usd"]})
            asset_count += 3
            if row["mode"] == "model-only":
                model_only_jobs[row["agent_key"]] = index
            entry = {"index": index, "agent_key": row["agent_key"], "mode": row["mode"],
                     **({"task_id": "model-only tasks", "trial": "all"} if row["mode"] == "model-only"
                        else {"task_id": row["task_id"], "trial": row["trial"]})}
            # Models and modes on one subscription share a matrix, so they share its limit.
            if row["paid_by"] == "plan":
                subscription_matrices.setdefault(config.agents[row["agent_key"]].harness, []).append(entry)
            else:
                api_matrix.append(entry)
    (args.output / "trials.json").write_text(json.dumps(scheduled, indent=2) + "\n")
    (args.output / "regrades.json").write_text(json.dumps(regrades, indent=2) + "\n")
    deferred = len(report["missing"]) - sum(entry["missing_trials"] for entry in scheduled)
    if deferred:
        print(f"Deferred {deferred} trials to a later run.", file=sys.stderr)
    if args.github_output:
        with args.github_output.open("a") as output:
            output.write(f"api_matrix={json.dumps({'include': api_matrix}, separators=(',', ':'))}\n")
            output.write(f"api_trials={len(api_matrix)}\n")
            for name, matrix in subscription_matrices.items():
                key = name.replace("-", "_")
                output.write(f"{key}_matrix={json.dumps({'include': matrix}, separators=(',', ':'))}\n")
                output.write(f"{key}_trials={len(matrix)}\n")
            output.write(f"scheduled_trials={len(scheduled)}\n")
            output.write(f"regrade_matrix={json.dumps({'include': regrade_matrix}, separators=(',', ':'))}\n")
            output.write(f"scheduled_regrades={len(regrades)}\n")
            output.write(f"deferred_regrades={deferred_regrades}\n")
    return status if options.budget else 0


def git_auth_env(environment=None):
    base = os.environ if environment is None else environment
    token = base.get("GH_TOKEN")
    if not token:
        return base
    auth = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return {**base, "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
            "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {auth}"}


def fetch_recorded_refs():
    env = git_auth_env()
    try:
        listed = command("git", "ls-remote", "--heads", "origin", BASE_BRANCH, RESULTS_BRANCH,
                         capture_output=True, env=env).stdout
        heads = {line.split("\t", 1)[1].removeprefix("refs/heads/")
                 for line in listed.splitlines() if "\t" in line}
        if BASE_BRANCH not in heads:
            raise ValueError(f"Cannot fetch recorded results from origin: origin has no {BASE_BRANCH} branch.")
        refs = [f"+refs/heads/{branch}:refs/remotes/origin/{branch}"
                for branch in (BASE_BRANCH, RESULTS_BRANCH) if branch in heads]
        # A trial CI job's checkout has one commit, and one more of each branch is enough to read its files.
        # A full clone fetches as usual, because a depth would cut its history.
        shallow = command("git", "rev-parse", "--is-shallow-repository", capture_output=True).stdout.strip() == "true"
        command("git", "fetch", "--no-tags", *(["--depth=1"] if shallow else []), "origin", *refs,
                capture_output=True, env=env)
    except subprocess.CalledProcessError as error:
        detail = (error.stderr or error.stdout or str(error)).strip()
        raise ValueError(f"Cannot fetch recorded results from origin: {detail}") from error
    if RESULTS_BRANCH not in heads:
        subprocess.run(["git", "update-ref", "-d", f"refs/remotes/origin/{RESULTS_BRANCH}"], capture_output=True)


def read_recorded_rows():
    """Read and fold recorded rows from origin/main and origin/ci/results, failing if they cannot be read."""
    base_ref = f"refs/remotes/origin/{BASE_BRANCH}"
    if subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{base_ref}^{{commit}}"],
                      capture_output=True).returncode != 0:
        raise ValueError(f"Cannot read recorded results: {base_ref} is unavailable.")
    refs = [base_ref]
    results_ref = f"refs/remotes/origin/{RESULTS_BRANCH}"
    if subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{results_ref}^{{commit}}"],
                      capture_output=True).returncode == 0:
        refs.append(results_ref)
    rows = []
    for ref in refs:
        shown = subprocess.run(["git", "show", f"{ref}:results/rows.jsonl"], capture_output=True, text=True)
        if shown.returncode != 0:
            listed = subprocess.run(["git", "ls-tree", ref, "--", "results/rows.jsonl"], capture_output=True, text=True)
            if listed.returncode != 0 or listed.stdout.strip():
                detail = (shown.stderr or listed.stderr or "git show failed").strip()
                raise ValueError(f"Cannot read recorded results from {ref}:results/rows.jsonl: {detail}")
            continue
        try:
            parsed = [json.loads(line) for line in shown.stdout.splitlines() if line.strip()]
        except json.JSONDecodeError as error:
            raise ValueError(f"Cannot read recorded results from {ref}:results/rows.jsonl: {error}") from error
        # A trial CI job has no git history, so rows are read as recorded. A row older than the current schema
        # has no hashes and matches no planned trial.
        rows = fold_rows(rows, [row for row in parsed if row.get("schema_version") == SCHEMA_VERSION])
    return rows


def git_differs(base_ref, *paths):
    result = subprocess.run(["git", "diff", "--quiet", "HEAD", base_ref, "--", *paths], capture_output=True, text=True)
    if result.returncode == 0:
        return False
    if result.returncode == 1:
        return True
    detail = (result.stderr or result.stdout or f"exit {result.returncode}").strip()
    raise ValueError(f"Cannot compare {', '.join(paths)} against {base_ref}: {detail}")


def trial_label(item):
    return f"{item['task_id']}, {item['model']}, {item['mode']}, trial {item['trial']}"


def filter_trial(args):
    """Filter one planned trial or regrade entry against results on main and ci/results."""
    if args.fetch:
        fetch_recorded_refs()
    plan_file = args.plan / ("regrades.json" if args.regrade else "trials.json")
    scheduled = json.loads(plan_file.read_text())
    if not 0 <= args.index < len(scheduled):
        raise ValueError("Trial index is outside the admitted plan")
    report = scheduled[args.index]
    recorded = {trial_identity(row): row for row in read_recorded_rows()}
    base_ref = f"refs/remotes/origin/{BASE_BRANCH}"
    items = report.get("regrades", []) if args.regrade else report["missing"]
    kept, changed, stays = [], [], False
    for item in items:
        label = trial_label(item)
        saved = recorded.get(trial_identity(item))
        item_gen = item.get("checks_generation", 0)
        item_retry = item["retry"]
        if saved is not None:
            saved_gen = saved.get("checks_generation", 0)
            saved_retry = saved["retry"]
            if (saved_gen, saved_retry) > (item_gen, item_retry):
                kind = "row" if saved["status"] == "error" else "result"
                prefix = "Skipping regrade" if args.regrade else "Skipping"
                print(f"{prefix} {label}: newer {saved['status']} {kind} recorded "
                      f"(checks generation {saved_gen}, retry {saved_retry}; plan is {item_gen}, {item_retry}).")
                continue
            if args.regrade:
                if saved.get("checks_hash") == item["checks_hash"]:
                    print(f"Skipping regrade {label}: already recorded with the planned checks "
                          f"(checks generation {saved_gen}, retry {saved_retry}).")
                    continue
            else:
                if saved["status"] in {"passed", "failed"} and saved_gen >= item_gen:
                    print(f"Skipping {label}: already has a recorded {saved['status']} result "
                          f"(checks generation {saved_gen}, retry {saved_retry}).")
                    continue
                if (saved_gen, saved_retry) == (item_gen, item_retry) and saved["status"] == "error":
                    error_kind = saved.get("error_kind")
                    if error_kind not in RERUNNABLE_ERRORS:
                        detail = f"recorded error ({error_kind})" if error_kind else "recorded error"
                        print(f"Skipping {label}: {detail} stays (checks generation {saved_gen}, retry {saved_retry}).")
                        stays = True
                        continue
                    print(f"Executing {label} again: recorded error ({error_kind}) allows a re-run.")
        if git_differs(base_ref, item["task_path"]):
            changed.append(label)
        else:
            kept.append(item)
    if changed:
        for label in changed:
            print(f"Stopped {label}: the task changed on main since this plan. Start a new CI run on main.", file=sys.stderr)
        if args.github_output:
            with args.github_output.open("a") as output:
                output.write("run=false\n")
        return 1
    if args.regrade:
        report["regrades"] = kept
    else:
        report["missing"] = kept
        report["missing_trials"] = len(kept)
    report["selected"] = [list(trial_identity(item)) for item in kept]
    report["worst_case_usd"] = round(sum(item["worst_case_usd"] for item in kept), 8)
    plan_file.write_text(json.dumps(scheduled, indent=2) + "\n")
    if stays:
        print("A recorded error that stays executes again only in a new CI run, when the retry rule allows, "
              "or from runner/redo.json.")
    if not kept:
        print("Nothing left to execute.")
    if args.github_output:
        with args.github_output.open("a") as output:
            output.write(f"run={'true' if kept else 'false'}\n")
    return 0


def run_trial(args):
    scheduled = json.loads((args.plan / ("regrades.json" if getattr(args, "regrade", False) else "trials.json")).read_text())
    if not 0 <= args.index < len(scheduled):
        raise ValueError("Trial index is outside the admitted plan")
    report = scheduled[args.index]
    for item in report["missing"]:
        item["task_path"] = str(Path(item["task_path"]).resolve())
    for item in report.get("regrades", []):
        item["task_path"] = str(Path(item["task_path"]).resolve())
        item["saved_work"] = {key: str((args.plan / value).resolve()) for key, value in item["saved_work"].items()}
    config = load_job(args.plan / "config.json")
    secrets = secret_values(config, [Path(item["task_path"]) for item in [*report["missing"], *report.get("regrades", [])]])
    report = budget_check(report, report["worst_case_usd"], required=True)
    previous = previous_rows(args.output, args.plan / "rows.jsonl")
    args.output.mkdir(parents=True, exist_ok=True)
    public = args.output / "public"
    if public.exists():
        import shutil
        shutil.rmtree(public)
    (args.output / "plan.json").write_text(json.dumps(report, indent=2) + "\n")
    # Harbor uploads this file itself; it must stay outside the artifact directory.
    with tempfile.TemporaryDirectory(prefix="ethevals-auth-") as directory:
        auth = os.environ.pop("CODEX_AUTH_JSON", None)
        old_path = os.environ.get("CODEX_AUTH_JSON_PATH")
        try:
            if auth:
                path = Path(directory) / "auth.json"
                # Harbor gives the task's copy to the agent user with mode 600, so this copy stays private too.
                path.touch(mode=0o600)
                path.write_text(auth)
                os.environ["CODEX_AUTH_JSON_PATH"] = str(path)
            success = asyncio.run(run(report, config, args.output, previous, publication_secrets=secrets))
            print(f"Results rows: {args.output / 'rows.jsonl'}")
            return 0 if success else 1
        finally:
            check_output(args.output, secrets, require_inventory=True)
            stage_artifact(args.output, public)
            if old_path is None:
                os.environ.pop("CODEX_AUTH_JSON_PATH", None)
            else:
                os.environ["CODEX_AUTH_JSON_PATH"] = old_path


RESULTS_PR_INTRO = (
    "Add completed trials and execution errors. Trajectories and verifier output link to results releases. "
    "Approve the PR checks before merging. Errors retry within the retry cap on the next run."
)
RESULTS_PR_TABLE_CAP = 80


def _table_cell(text, limit=220):
    clean = re.sub(r"\s+", " ", str(text or "")).strip().replace("|", "\\|")
    return clean if len(clean) <= limit else clean[:limit - 1] + "…"


def _row_label(row):
    harness, model, effort, mode = row.get("harness"), row.get("model") or "unknown", row.get("effort"), row.get("mode")
    head = f"{harness} / {model}" if harness else model
    suffix = effort or (mode if mode == "model-only" else None)
    return f"{head} ({suffix})" if suffix else head


def _refusal_sort_key(row):
    ref = row["refusal"]
    rank = 0 if ref.get("source") == "provider" else 1 if ref.get("kind") == "refused" else 2
    return (rank, row.get("task_id") or "", row.get("model") or "", row.get("trial") or 0)


def _artifact_key(meta):
    return (meta.get("task_id"), meta.get("mode"), meta.get("harness"),
            meta.get("model"), meta.get("effort"), meta.get("trial"))


def collect_refusal_notes(output):
    """Read unclassified warnings and unverified quotes from downloaded trial artifacts."""
    latest = {}
    for run_dir in sorted(output.glob("trial-run-*")):
        for job_dir in sorted((run_dir / "jobs").glob("*")):
            board_path = job_dir / "board.json"
            if not board_path.is_file() or (job_dir / "regrade.json").is_file():
                continue
            receipt = job_dir / RECEIPT
            try:
                if receipt.is_file() and json.loads(receipt.read_text()).get("withheld"):
                    continue
                meta = current_names(json.loads(board_path.read_text()))
            except (ValueError, OSError):
                continue
            for refusal_path in sorted(job_dir.glob("*/refusal.json")):
                try:
                    data = json.loads(refusal_path.read_text())
                except (ValueError, OSError):
                    continue
                if not isinstance(data, dict):
                    continue
                key = _artifact_key(meta)
                order = (meta.get("retry", 0), run_dir.name)
                if key not in latest or order >= latest[key][0]:
                    latest[key] = (order, meta, data)
    unclassified, unverified_quotes = [], {}
    for key, (_, meta, data) in sorted(latest.items(), key=lambda pair: tuple(str(v or "") for v in pair[0])):
        if data.get("status") == "unclassified":
            unclassified.append({**{k: meta.get(k) for k in ("task_id", "harness", "model", "effort", "mode", "trial")},
                                 "reason": data.get("reason") or "Classifier failed."})
        elif data.get("status") == "classified" and data.get("quote_verified") is False and data.get("unverified_quote"):
            unverified_quotes[key] = str(data["unverified_quote"])
    return unclassified, unverified_quotes


def results_pr_body(rows, base_rows, *, unclassified=(), unverified_quotes=None):
    """Build the Record trial results PR description from rows that differ from main."""
    base_by_id = {trial_identity(row): row for row in base_rows}
    changed = [row for row in rows if base_by_id.get(trial_identity(row)) != row]
    passed = sum(1 for row in changed if row.get("status") == "passed")
    failed = sum(1 for row in changed if row.get("status") == "failed")
    errors = sum(1 for row in changed if row.get("status") == "error")
    flagged = sorted(
        [row for row in changed if row.get("status") != "passed" and isinstance(row.get("refusal"), dict)],
        key=_refusal_sort_key,
    )
    provider = sum(1 for row in flagged if row["refusal"].get("source") == "provider")
    model = sum(1 for row in flagged if row["refusal"].get("kind") == "refused" and row["refusal"].get("source") == "model")
    defensive = sum(1 for row in flagged if row["refusal"].get("kind") == "defensive")
    unverified = sum(1 for row in flagged if row["refusal"].get("quote_verified") is False)
    unverified_quotes = unverified_quotes or {}
    changed_by_key = {_artifact_key(row): row for row in changed}
    unclassified = [item for item in unclassified
                    if _artifact_key(item) not in changed_by_key
                    or (changed_by_key[_artifact_key(item)].get("status") == "failed"
                        and not changed_by_key[_artifact_key(item)].get("refusal"))]

    refusal_parts = []
    if provider:
        refusal_parts.append(f"{provider} refused (provider)")
    if model:
        refusal_parts.append(f"{model} refused (model)")
    if defensive:
        refusal_parts.append(f"{defensive} defensive")
    refusal_summary = ", ".join(refusal_parts) if refusal_parts else "none"
    warnings = []
    if unverified:
        warnings.append(f"{unverified} unverified {'quote' if unverified == 1 else 'quotes'}")
    if unclassified:
        warnings.append(f"{len(unclassified)} unclassified")
    if warnings:
        refusal_summary += " (" + ", ".join(warnings) + ")"

    lines = [
        RESULTS_PR_INTRO,
        "",
        "### Summary",
        f"- **Rows in this PR:** {len(changed)} ({passed} passed, {failed} failed, {errors} errors)",
        f"- **Refusals and defensive:** {refusal_summary}",
    ]

    if flagged:
        lines += [
            "",
            "### Refusal and defensive review",
            "",
            "| Task | Model | Trial | Label | Checks | Reason and quote | Trajectory |",
            "| --- | --- | ---: | --- | --- | --- | --- |",
        ]
        for row in flagged[:RESULTS_PR_TABLE_CAP]:
            ref = row["refusal"]
            is_provider = ref.get("source") == "provider"
            label = ("Refused (provider)" if is_provider else
                     "Refused (model)" if ref.get("kind") == "refused" else "Defensive")
            if ref.get("quote_verified") is False:
                label += " (unverified quote)"
            checks = row.get("checks") or {}
            checks_text = (f"{sum(1 for c in checks.values() if isinstance(c, dict) and c.get('passed'))}/{len(checks)}"
                           if checks else "—")
            if is_provider:
                detail = f"Stop reason: `{_table_cell(ref.get('stop_reason') or 'unknown', 120)}`"
            else:
                parts = []
                if ref.get("reason"):
                    parts.append(_table_cell(ref["reason"]))
                if ref.get("quote_verified") is False:
                    raw_quote = unverified_quotes.get(_artifact_key(row))
                    parts.append(f'Unverified quote: *"{_table_cell(raw_quote)}"*' if raw_quote else "*Quote omitted (failed verification)*")
                elif ref.get("quote"):
                    parts.append(f'*"{_table_cell(ref["quote"])}"*')
                detail = "<br>".join(parts) if parts else "—"
            url = row.get("trajectory_url") or ""
            link = f"[View]({url})" if url.startswith(("https://", "http://")) else "—"
            lines.append(
                f"| `{_table_cell(row.get('task_id'), 100)}` | `{_table_cell(_row_label(row), 100)}` "
                f"| {row.get('trial', '')} | {label} | {checks_text} | {detail} | {link} |"
            )
        if len(flagged) > RESULTS_PR_TABLE_CAP:
            lines += ["", f"… and {len(flagged) - RESULTS_PR_TABLE_CAP} more flagged rows in `results/rows.jsonl`."]

    dropped = [row for row in flagged if row["refusal"].get("quote_verified") is False]
    if dropped:
        lines += [
            "",
            "### Dropped quotes (needs review)",
            "",
            "These quotes were omitted from `results/rows.jsonl` because they did not match a single visible agent message verbatim. Check the trajectory to pick an exact sentence or verify the label.",
            "",
        ]
        for row in dropped[:RESULTS_PR_TABLE_CAP]:
            ref = row["refusal"]
            label = "Refused (model)" if ref.get("kind") == "refused" else "Defensive"
            raw_quote = unverified_quotes.get(_artifact_key(row))
            attempted = f'tried *"{_table_cell(raw_quote)}"*' if raw_quote else "*quote omitted (failed verification)*"
            url = row.get("trajectory_url") or ""
            link = f" ([View trajectory]({url}))" if url.startswith(("https://", "http://")) else ""
            lines.append(
                f"- `{_table_cell(row.get('task_id'), 100)}` · `{_table_cell(_row_label(row), 100)}` "
                f"· trial {row.get('trial', '')} ({label}): {attempted}{link}"
            )
        if len(dropped) > RESULTS_PR_TABLE_CAP:
            lines.append(f"- … and {len(dropped) - RESULTS_PR_TABLE_CAP} more rows with dropped quotes.")

    if unclassified:
        lines += ["", "### Unclassified trials (classifier skipped or failed)", ""]
        for item in unclassified[:RESULTS_PR_TABLE_CAP]:
            lines.append(
                f"- `{_table_cell(item.get('task_id'), 100)}` · `{_table_cell(_row_label(item), 100)}` "
                f"· trial {item.get('trial', '')}: {_table_cell(item.get('reason'))}"
            )
        if len(unclassified) > RESULTS_PR_TABLE_CAP:
            lines.append(f"- … and {len(unclassified) - RESULTS_PR_TABLE_CAP} more unclassified trials.")

    return "\n".join(lines)


def commit_results(rows, repo, publish, *, unclassified=(), unverified_quotes=None):
    if not publish:
        print(f"Dry run: record {len(rows)} rows on {RESULTS_BRANCH}.")
        return
    environment = {**os.environ, "GIT_AUTHOR_NAME": "github-actions[bot]", "GIT_COMMITTER_NAME": "github-actions[bot]",
                   "GIT_AUTHOR_EMAIL": "41898282+github-actions[bot]@users.noreply.github.com",
                   "GIT_COMMITTER_EMAIL": "41898282+github-actions[bot]@users.noreply.github.com"}
    # The publisher's checkout can be old. Source always comes from the current base branch.
    base = f"refs/remotes/origin/{BASE_BRANCH}"
    parents = ["-p", base]
    ref = f"refs/remotes/origin/{RESULTS_BRANCH}"
    has_results = subprocess.run(["git", "show-ref", "--verify", "--quiet", ref]).returncode == 0
    if has_results:
        parents += ["-p", ref]
    with tempfile.TemporaryDirectory() as directory:
        environment["GIT_INDEX_FILE"] = str(Path(directory) / "index")
        row_file = Path(directory) / "rows.jsonl"
        write_rows(row_file, rows)
        command("git", "read-tree", base, env=environment)
        blob = command("git", "hash-object", "-w", row_file, capture_output=True).stdout.strip()
        command("git", "update-index", "--add", "--cacheinfo", f"100644,{blob},results/rows.jsonl", env=environment)
        tree = command("git", "write-tree", capture_output=True, env=environment).stdout.strip()
        previous_tree = command("git", "rev-parse", f"{ref if has_results else base}^{{tree}}", capture_output=True).stdout.strip()
        commit = command("git", "commit-tree", tree, *parents, "-m", "Record trials and trajectory links",
                         capture_output=True, env=environment).stdout.strip() if tree != previous_tree else None
    environment.pop("GIT_INDEX_FILE")
    if commit:
        auth = base64.b64encode(f"x-access-token:{os.environ['GH_TOKEN']}".encode()).decode()
        command("git", "push", "origin", f"{commit}:refs/heads/{RESULTS_BRANCH}",
                env={**environment, "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
                     "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {auth}"})
        command("git", "update-ref", ref, commit)
    if not (commit or has_results):
        return
    if subprocess.run(["git", "diff", "--quiet", base, ref]).returncode == 0:
        return
    base_content = stored_file(base, "results/rows.jsonl") or ""
    base_rows = [json.loads(line) for line in base_content.splitlines() if line.strip()]
    body = results_pr_body(rows, base_rows, unclassified=unclassified, unverified_quotes=unverified_quotes)
    existing = json.loads(command("gh", "pr", "list", "--repo", repo, "--head", RESULTS_BRANCH,
                                  "--base", BASE_BRANCH, "--state", "open", "--json", "number", capture_output=True).stdout)
    if not existing:
        command("gh", "pr", "create", "--repo", repo, "--head", RESULTS_BRANCH, "--base", BASE_BRANCH,
                "--title", "Record trial results", "--body", body)
    else:
        command("gh", "pr", "edit", str(existing[0]["number"]), "--repo", repo, "--body", body)


def publish_artifacts(args):
    # Rebuild rows at their new download paths, even after an interrupted job.
    rows = []
    combined = args.output / "combined"
    for output in sorted(args.output.glob("trial-run-*")):
        for folder in sorted((output / "jobs").glob("*")):
            receipt = folder / RECEIPT
            if not receipt.is_file() or not json.loads(receipt.read_text()).get("withheld"):
                require_checked(folder)
        rows = fold_rows(rows, recover_rows(output))
    if not rows:
        return 0
    unclassified, unverified_quotes = collect_refusal_notes(args.output)
    try:
        report = publish_logs(combined, args.repo, args.run_id, args.commit, rows=rows)
        linked = result_record(report["rows"])
        write_rows(combined / "rows.jsonl", linked)
        commit_results(linked, args.repo, args.publish, unclassified=unclassified, unverified_quotes=unverified_quotes)
        if args.publish:
            report = publish_logs(combined, args.repo, args.run_id, args.commit,
                                  publish=True, rows=rows)
        (combined / "release.json").write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report, indent=2))
    except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"{combined}: publication failed: {error}", file=sys.stderr)
        return 1
    return 0


# Oracle and nop results depend only on task folders and the code that runs them.
# These paths reach neither, so a pull request that changes only them skips the oracle and nop runs.
NO_TASK_EFFECT = ("site/", "docs/", "results/", "runner/tests/", "runner/README.md")
FREE_SHARDS = 4  # shards when every task is checked
TASKS_PER_SHARD = 10  # an oracle and a nop run take about 77 seconds per task


def free_scope(changed, tasks):
    """The tasks whose oracle and nop runs a change can affect: "none", a list of task folders, or "all".

    `tasks` holds the task folders at head. A path inside one selects that task. Any other path under
    tasks/, such as a deleted task or a shared folder, selects every task, and so does a task folder whose
    name the workflow's shell could split or expand. Outside tasks/, only NO_TASK_EFFECT and top-level
    Markdown select nothing.
    """
    selected = set()
    for path in changed:
        if path.startswith("tasks/"):
            folder = next((task for task in tasks if path.startswith(f"{task}/")), None)
            if folder is None or not re.fullmatch(r"[A-Za-z0-9._/-]+", folder):
                return "all"
            selected.add(folder)
        elif not (path.startswith(NO_TASK_EFFECT) or re.fullmatch(r"[^/]+\.md", path)):
            return "all"
    return sorted(selected) or "none"


def docker_scope(changed):
    """Whether a change can affect the Docker proofs: anything but the site, docs, results, or top-level Markdown."""
    return any(not re.match(r"(site/|docs/|results/|[^/]+\.md$)", path) for path in changed)


def shard(items, spec):
    """Shard I of N, written I/N: every Nth item from position I. The N shards hold each item once."""
    index, count = map(int, spec.split("/"))
    if not 1 <= index <= count:
        raise ValueError("--shard must be I/N with 1 <= I <= N")
    return items[index - 1::count]


def scope(args):
    """Print which checks a pull request needs, as GitHub job outputs."""
    changed = command("git", "diff", "--name-only", "--no-renames", args.base, "HEAD",
                      capture_output=True).stdout.splitlines()
    root = Path(command("git", "rev-parse", "--show-toplevel", capture_output=True).stdout.strip())
    tasks = {path.parent.relative_to(root).as_posix() for path in (root / "tasks").rglob("task.toml")}
    if not tasks:
        raise ValueError(f"No task folders found under {root / 'tasks'}.")
    free = free_scope(changed, tasks)
    count = 0 if free == "none" else FREE_SHARDS if free == "all" else min(FREE_SHARDS, -(-len(free) // TASKS_PER_SHARD))
    lines = [f"docker={str(docker_scope(changed)).lower()}", f"free={str(count > 0).lower()}",
             f"shards={json.dumps(list(range(1, count + 1)))}",
             f"tasks={' '.join(free) if isinstance(free, list) else ''}"]
    print("\n".join(lines))
    if args.github_output:
        with args.github_output.open("a") as output:
            output.write("".join(f"{line}\n" for line in lines))
    return 0


def checks(args):
    # CI runs the parts as parallel jobs; locally, the default runs them all in order.
    tasks = None  # the free check's default: every task
    if args.part == "free" and (args.tasks or args.shard):
        tasks = sorted(args.tasks or (path.parent for path in Path("tasks").rglob("task.toml")))
        tasks = shard(tasks, args.shard) if args.shard else tasks
    free = args.part in ("all", "free") and tasks != []
    if free or args.part in ("all", "docker"):
        images(argparse.Namespace(publish=False))
    if free:
        command(sys.executable, "-m", "ethevals.cli", "free-check", "--output", args.output / "harbor",
                *(["--tasks", *tasks] if tasks else []))
    elif args.part == "free":
        print("No tasks in this shard.")
    if args.part == "unit":
        command(sys.executable, "-m", "ethevals.cli", "lint")
    if args.part in ("all", "unit"):
        command(sys.executable, "-m", "pytest", "-q")
    if args.part in ("all", "docker"):
        # Pytest reads a bare "I/N" as a test path before it loads the option, so pass it joined.
        shard_option = [f"--shard={args.shard}"] if args.shard else []
        command(sys.executable, "-m", "pytest", "-q", "--run-docker", "-m", "docker", *shard_option)
    if args.part in ("all", "unit"):
        for task in ("test", "typecheck", "lint", "build"):
            command("pnpm", task, cwd="site")
    return 0


def hf_get(repo, path):
    token = os.environ.get("HF_TOKEN")
    request = Request(f"https://huggingface.co/api/datasets/{repo}/{path}",
                      headers={"Authorization": f"Bearer {token}"} if token else {})
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def hf_tag(sha):
    return f"gh-{sha[:7]}"


def job_images(plan, index, regrade):
    """Shared image tags that the task folders of one planned job name."""
    report = json.loads((plan / ("regrades.json" if regrade else "trials.json")).read_text())[index]
    folders = {Path(item["task_path"]) for item in [*report["missing"], *report.get("regrades", [])] if item.get("kind") != "carry"}
    text = "\n".join(file.read_text(errors="replace") for folder in folders
                     for file in sorted(folder.rglob("*")) if file.is_file())
    return set(re.findall(r"ghcr\.io/buidlguidl/ethevals-[\w:.-]+", text))


def pull(tag):
    """Pull a published image built from the same inputs as its tag.

    Packages fetched during the build, such as Python dependencies, are not pinned, so they can differ from a local build.
    """
    with tempfile.TemporaryDirectory(prefix="ethevals-public-image-") as anonymous:
        try:
            command("docker", "--config", anonymous, "pull", tag)
            return True
        except subprocess.CalledProcessError:
            # release.yml pushes new tags during the same push to main, so a trial can start first.
            print(f"{tag} could not be pulled; building it locally", file=sys.stderr)
            return False


def published(tag):
    """Whether readers without credentials can see the tag on GHCR.

    GHCR answers 404 for a missing tag and refuses the read token with 403 for a missing or private package.
    Any other failure is no answer, and it raises so that publication stops instead of replacing a published tag.
    """
    repository, reference = tag.removeprefix("ghcr.io/").rsplit(":", 1)
    try:
        with urlopen(f"https://ghcr.io/token?scope=repository:{repository}:pull", timeout=30) as response:
            token = json.load(response)["token"]
        kinds = ("vnd.oci.image.index.v1", "vnd.docker.distribution.manifest.list.v2",
                 "vnd.oci.image.manifest.v1", "vnd.docker.distribution.manifest.v2")
        manifest = Request(f"https://ghcr.io/v2/{repository}/manifests/{reference}", method="HEAD", headers={
            "Authorization": f"Bearer {token}", "Accept": ", ".join(f"application/{kind}+json" for kind in kinds)})
        with urlopen(manifest, timeout=30):
            return True
    except HTTPError as error:
        if error.code in (403, 404):
            return False
        raise


def images(args):
    directory = Path(__file__).resolve().parents[1] / "runner/ethevals/images"
    plan = getattr(args, "plan", None)
    needed = None if plan is None else job_images(plan, args.index, args.regrade)
    pushed = []
    for name, inputs in BUILD_INPUTS.items():
        dockerfile = inputs[0]
        tag = "ghcr.io/buidlguidl/" + image_tag(directory, name)
        if args.publish:
            # A tag is a hash of the build inputs, so a published tag already holds this image.
            if published(tag):
                print(f"{tag} is already published; leaving it as it is")
                continue
            command("docker", "buildx", "build", "--platform", "linux/amd64,linux/arm64", "--push",
                    "--file", directory / dockerfile, "--tag", tag, directory)
            pushed.append(tag)
        elif needed is None or (tag in needed and not pull(tag)):
            command("docker", "build", "--file", directory / dockerfile, "--tag", tag, directory)
    # GHCR starts new packages as private. Do not publish tasks until readers can pull them.
    for tag in pushed:
        if not published(tag):
            raise ValueError(f"{tag} was pushed but readers without credentials cannot see it")
    return 0


def release(args):
    if not args.license:
        raise ValueError("Choose the dataset license before a release")
    paths = sorted(path.parent for path in Path("tasks").rglob("task.toml"))
    print(json.dumps(write_hf(paths, args.output, args.hf_repo, args.license), indent=2))
    commit = command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()
    tag = hf_tag(commit)
    message = f"ETH Evals from BuidlGuidl/ethevals@{commit}"
    command_line = ["hf", "upload", args.hf_repo, str(args.output), ".", "--repo-type", "dataset",
                    "--commit-message", message, "--delete", "tasks/*", "--delete", "data/*"]
    if args.publish:
        command(*command_line)
        head, tags = hf_get(args.hf_repo, "commits/main")[0], hf_get(args.hf_repo, "refs")["tags"]
        if head["title"] == message and tag not in {ref["name"] for ref in tags}:
            command("hf", "repo", "tag", "create", args.hf_repo, tag, "--repo-type", "dataset", "--revision", head["id"])
    else:
        print(json.dumps({"dry_run": True, "command": command_line, "tag": tag}))
    return 0


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    checks_parser = commands.add_parser("checks")
    checks_parser.add_argument("--output", type=Path, required=True)
    checks_parser.add_argument("--part", choices=("all", "unit", "free", "docker"), default="all",
                               help="Run one part of the PR job: unit and site, the free check, or the Docker proofs.")
    checks_parser.add_argument("--shard", help="Run shard I of N, written I/N: of the oracle and nop runs with --part free, "
                                    "of the Docker proofs with --part docker or all.")
    checks_parser.add_argument("--tasks", nargs="+", type=Path,
                               help="With --part free, run the oracle and nop runs on these task folders only.")
    scope_parser = commands.add_parser("scope", help="Print which checks the changes since a base commit need.")
    scope_parser.add_argument("--base", required=True, help="The commit the pull request starts from.")
    scope_parser.add_argument("--github-output", type=Path)
    builder = commands.add_parser("images", help="Build shared images with the GHCR tags used by task folders.")
    builder.add_argument("--publish", action="store_true", help="Push multi-architecture images to GHCR.")
    builder.add_argument("--plan", type=Path,
                         help="Prepare only the images that one planned job's tasks name, pulling each published one.")
    builder.add_argument("--index", type=int, help="With --plan, the planned job's index.")
    builder.add_argument("--regrade", action="store_true", help="With --plan, read the planned regrades.")
    planner = commands.add_parser("plan-trials")
    planner.add_argument("--output", type=Path, required=True)
    planner.add_argument("--restore-results", action="store_true")
    planner.add_argument("--github-output", type=Path)
    planner.add_argument("--filter", action="append", default=[], metavar="NAME=VALUE",
                         help="Set modes, models, or pillars from names separated by commas or spaces, or n-attempts from one "
                              "positive whole number. A blank value changes nothing.")
    trial = commands.add_parser("run-trial")
    trial.add_argument("--plan", type=Path, required=True)
    trial.add_argument("--index", type=int, required=True)
    trial.add_argument("--output", type=Path, required=True)
    trial.add_argument("--regrade", action="store_true")
    filter_parser = commands.add_parser("filter-trial", help="Skip planned trials already recorded on main or ci/results.")
    filter_parser.add_argument("--plan", type=Path, required=True)
    filter_parser.add_argument("--index", type=int, required=True)
    filter_parser.add_argument("--regrade", action="store_true")
    filter_parser.add_argument("--fetch", action="store_true",
                               help="Fetch current main and ci/results from origin before reading recorded rows.")
    filter_parser.add_argument("--github-output", type=Path)
    publisher = commands.add_parser("publish-results")
    publisher.add_argument("--output", type=Path, required=True)
    publisher.add_argument("--repo", required=True)
    publisher.add_argument("--publish", action="store_true")
    publisher.add_argument("--run-id", required=True)
    publisher.add_argument("--commit", required=True)
    release_parser = commands.add_parser("release")
    release_parser.add_argument("--output", type=Path, required=True)
    release_parser.add_argument("--hf-repo", default=DEFAULT_REPO)
    release_parser.add_argument("--license")
    release_parser.add_argument("--publish", action="store_true")
    args, run_args = parser.parse_known_args()
    try:
        if args.command == "plan-trials":
            # The filters come last, so a filter replaces the same option from the command line.
            return plan_trials(args, [*run_args, *filter_options(args.filter)])
        args = parser.parse_args()
        if args.command == "run-trial":
            return run_trial(args)
        if args.command == "filter-trial":
            return filter_trial(args)
        if args.command == "images":
            if args.plan and args.index is None:
                raise ValueError("--plan needs --index")
            return images(args)
        if args.command == "publish-results":
            return publish_artifacts(args)
        if args.command == "checks":
            return checks(args)
        if args.command == "scope":
            return scope(args)
        return release(args)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(2, f"ci: {error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
