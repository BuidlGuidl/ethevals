import argparse
import asyncio
import json
import math
import os
import subprocess
from pathlib import Path


def positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def parse_args(argv=None):
    parser = argparse.ArgumentParser(prog="ethevals")
    commands = parser.add_subparsers(dest="command", required=True)
    parsers = {name: commands.add_parser(name) for name in
               ("run", "plan", "regrade", "catalog", "export-hf", "publish-logs", "upload-hub", "stamp-rows")}
    parsers["stamp-rows"].add_argument("--rows", type=Path, default=Path("results/rows.jsonl"))
    backfill = parsers["backfill-refusals"] = commands.add_parser(
        "backfill-refusals", help="Give saved failed rows their refusal label (ADR 0049). Needs ANTHROPIC_API_KEY.")
    backfill.add_argument("--rows", type=Path, default=Path("results/rows.jsonl"))
    backfill.add_argument("--cache", type=Path, default=Path("results/refusal-cache"),
                          help="Downloaded saved work and finished labels, so a stopped backfill resumes.")
    backfill.add_argument("--report", type=Path, help="Write every flagged, unverified, and unclassified row here.")
    backfill.add_argument("--concurrency", type=positive, default=8)
    backfill.add_argument("--cap", type=float, help="Stop new classifier calls after this many USD.")
    backfill.add_argument("--dry-run", action="store_true", help="Report without writing the rows.")
    backfill.add_argument("--reclassify", action="store_true", help="Label rows that already have a model label again.")
    for name in ("lint", "free-check"):
        parsers[name] = commands.add_parser(name, help="Check Harbor task folders.")
        parsers[name].add_argument("--tasks", nargs="+", type=Path, help="Task folders. Defaults to tasks/**/task.toml.")
        parsers[name].add_argument("--config", type=Path, help="Board-wide Harbor job settings.")
    parsers["free-check"].add_argument("--output", type=Path, default=Path("results/free-check"))
    parsers["free-check"].add_argument("--concurrency", type=positive, default=os.getenv("ETHEVALS_FREE_CONCURRENCY", "1"),
                                       help="Run up to this many small tasks at once. Default is 1.")
    for name in ("run", "plan", "regrade", "catalog"):
        command = parsers[name]
        command.add_argument("--tasks", nargs="+", type=Path, help="Task folders. Defaults to tasks/**/task.toml.")
        command.add_argument("--config", type=Path, help="Board-wide Harbor job settings.")
    parsers["export-hf"].add_argument("--tasks", nargs="+", type=Path, help="Task folders. Defaults to tasks/**/task.toml.")
    parsers["run"].add_argument("--output", type=Path, default=Path("results"))
    parsers["plan"].add_argument("--output", type=Path, default=Path("results"))
    parsers["regrade"].add_argument("--output", type=Path, required=True)
    parsers["catalog"].add_argument("--output", type=Path, default=Path("results"))
    parsers["export-hf"].add_argument("--output", type=Path, required=True)
    parsers["publish-logs"].add_argument("--output", type=Path, required=True)
    parsers["upload-hub"].add_argument("--output", type=Path, required=True, help="Checked output directory to publish publicly to Harbor Hub.")
    parsers["upload-hub"].add_argument("--config", type=Path, help="Job settings with the Hub org and key variable.")
    parsers["run"].add_argument("--upload-hub", action="store_true", help="Publish checked job folders publicly to Harbor Hub.")
    for name in ("run", "plan", "regrade"):
        command = parsers[name]
        command.description = "Job n_attempts sets scored repeats; retry.max_retries caps reruns after eligible errors."
        command.add_argument("--agents", nargs="+", help="Agent keys from the job config.")
        command.add_argument("--models", nargs="+", help="Model keys from the job config.")
        command.add_argument("--modes", nargs="+", help="Modes from the job config: agent, model-only, or skills.")
        command.add_argument("--pillars", nargs="+", help="Pillars of the tasks: knowledge, build, act, or security.")
        repeats = command.add_mutually_exclusive_group()
        repeats.add_argument("--n-attempts", type=positive, help="Number of scored trials per task, agent, and mode.")
        repeats.add_argument("--trial", type=positive, help="One numbered trial with one task, agent, and mode.")
        command.add_argument("--retry-judge-error", action="store_true",
                             help="With --trial, admit one fresh execution after a judge error under the budget.")
        command.add_argument("--rows", type=Path, default=Path("results/rows.jsonl"), help="Rows used to find missing trials.")
        command.add_argument("--budget", type=float, help="USD admission budget. Every agent trial requires an explicit budget.")
        command.add_argument("--redo", type=Path, default=Path("runner/redo.json"), help="Saved trials to run once more.")
    parsers["regrade"].add_argument("--recheck", action="store_true",
                                    help="Decide the selected saved passes and fails again with the current checks.")
    parsers["export-hf"].add_argument("--hf-repo")
    parsers["export-hf"].add_argument("--license", help="HF dataset license identifier. Unset means undecided.")
    publisher = parsers["publish-logs"]
    publisher.add_argument("--repo", required=True, help="GitHub owner/repo for trajectories and verifier output.")
    publisher.add_argument("--run-id", required=True, help="Unique results run ID. The release tag is results-<run-id>.")
    publisher.add_argument("--commit", required=True, help="Full source commit SHA for the release tag.")
    publisher.add_argument("--publish", action="store_true", help="Create the GitHub release and upload trajectories and verifier output with gh.")
    return parser, parser.parse_args(argv)


def main(argv=None) -> int:
    parser, args = parse_args(argv)
    try:
        if args.command == "backfill-refusals":
            from .refusals import backfill_rows

            if args.cap is not None and (not math.isfinite(args.cap) or args.cap < 0):
                raise ValueError("--cap must be a finite, nonnegative USD amount")
            report = backfill_rows(args.rows, cache_dir=args.cache, report_path=args.report,
                                   concurrency=args.concurrency, cap_usd=args.cap, dry_run=args.dry_run,
                                   reclassify=args.reclassify)
            summary = {key: value for key, value in report.items() if key not in {"flagged", "unverified_quotes", "unclassified"}}
            summary.update(flagged=len(report["flagged"]), unverified_quotes=len(report["unverified_quotes"]),
                           unclassified=len(report["unclassified"]))
            print(json.dumps(summary, indent=2))
            return 0
        if args.command == "stamp-rows":
            from .stamp_rows import stamp_file
            print(f"Stamped {stamp_file(args.rows, Path.cwd())} rows.")
            return 0
        if args.command in {"plan", "run", "regrade", "catalog"}:
            from . import jobs
            from .job_config import load_job
            from .trial_rows import previous_rows, write_rows

            paths = args.tasks or sorted(path.parent for path in Path("tasks").rglob("task.toml"))
            if args.command == "catalog":
                jobs.write_catalog(paths, args.output)
                return 0
            if not paths:
                raise ValueError("No task folders found. Use --tasks or start from the repository root.")
            config = load_job(args.config)
            skill_bundle = jobs.load_skill_bundle() if "skills" in (args.modes or config.modes) else None
            previous = previous_rows(args.output, args.rows)
            report = jobs.budget_check(jobs.plan(
                paths, config, previous, agents=args.agents, models=args.models, modes=args.modes, pillars=args.pillars,
                n_attempts=args.n_attempts, trial=args.trial, skill_bundle=skill_bundle,
                retry_judge_error=args.retry_judge_error,
                saved_work=args.output / "saved-work",
                regrades_only=args.command == "regrade", redo=jobs.read_redo(args.redo),
                recheck=getattr(args, "recheck", False),
            ), args.budget, required=args.command in {"run", "regrade"})
            if args.command == "plan":
                print(json.dumps(report, indent=2))
                return 0 if report["within_budget"] else 1
            args.output.mkdir(parents=True, exist_ok=True)
            (args.output / "plan.json").write_text(json.dumps(report, indent=2) + "\n")
            if not report["within_budget"]:
                raise ValueError("Budget exceeded; no trials started")
            write_rows(args.output / "rows.jsonl", previous)
            from .hub import upload_hub
            from .secret_check import secret_values
            from .trial_rows import recover_rows, fold_rows, read_rows

            secrets = secret_values(config, [Path(item["task_path"]) for item in [*report["missing"], *report.get("regrades", [])]])
            hub_key = os.environ.pop(config.hub.key_env, None) if config.hub else None
            try:
                success = asyncio.run(jobs.run(report, config, args.output, previous, skill_bundle=skill_bundle,
                                               publication_secrets=secrets))
            finally:
                if hub_key is not None:
                    os.environ[config.hub.key_env] = hub_key
            if args.command == "run" and args.upload_hub:
                upload_hub(args.output, config)
                write_rows(args.output / "rows.jsonl", fold_rows(read_rows(args.output / "rows.jsonl"), recover_rows(args.output)))
            if args.command == "regrade":
                old = {jobs.trial_identity(item): item["source_row"] for item in report["regrades"]}
                selected = {tuple(identity) for identity in report["selected"]}
                for row in read_rows(args.output / "rows.jsonl"):
                    identity = jobs.trial_identity(row)
                    if identity in selected and old[identity]["status"] != row["status"]:
                        print(f"{row['task_id']} | {row['model']} | {row['mode']} | trial {row['trial']}: "
                              f"{old[identity]['status']} to {row['status']}")
            print(f"Results rows: {args.output / 'rows.jsonl'}")
            return 0 if success else 1
        if args.command == "export-hf":
            from .hf import DEFAULT_REPO, write_hf

            paths = args.tasks or sorted(path.parent for path in Path("tasks").rglob("task.toml"))
            print(json.dumps(write_hf(paths, args.output, args.hf_repo or DEFAULT_REPO, args.license), indent=2))
            return 0
        if args.command in {"lint", "free-check"}:
            from .harbor_tasks import lint_carry, lint_tasks
            from .job_config import load_job
            config = load_job(args.config)
            paths = args.tasks or sorted(path.parent for path in Path("tasks").rglob("task.toml"))
            if not paths:
                raise ValueError("No task folders found. Use --tasks or start from the repository root.")
            for path in lint_tasks(paths, config):
                lint_carry(path, config)
                print(f"{path}: lint passed")
            if args.command == "free-check":
                from .harbor_tasks import free_check
                asyncio.run(free_check(paths, args.output, concurrency=args.concurrency))
            return 0
        if args.command == "upload-hub":
            from .hub import upload_hub
            from .job_config import load_job
            from .trial_rows import recover_rows, write_rows

            upload_hub(args.output, load_job(args.config))
            write_rows(args.output / "rows.jsonl", recover_rows(args.output))
            return 0
        if args.command == "publish-logs":
            from .publish import publish_logs

            print(json.dumps(publish_logs(args.output, args.repo, args.run_id, args.commit,
                                         publish=args.publish), indent=2))
            return 0
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(2, f"ethevals: {error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
