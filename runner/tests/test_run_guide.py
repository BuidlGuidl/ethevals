"""Guard the run-evals-locally guide and Agent Skill against Harbor, runner, mode, path, pointer, and OpenCode config drift."""
import json
import re
import shlex
from pathlib import Path

import pytest
from harbor.cli.main import app as harbor_app
from typer.main import get_command

from ethevals.cli import parse_args
from ethevals.job_config import load_job
from support import ROOT, in_process

GUIDE = ROOT / "docs/run-evals-locally.md"
SKILL = ROOT / "docs/run-evals-locally/SKILL.md"
PLACEHOLDERS = {
    "<BUDGET>": "0",
    "<run-name>": "example-run",
    "YOUR_GITHUB_USER/ethevals": "example/ethevals",
    '"$(git rev-parse origin/main)"': "0" * 40,
}
POINTER_PREFIXES = ("runner/", "docs/", "site/", "tasks/")


def _code_blocks(markdown: str, language: str) -> list[str]:
    return re.findall(rf"```{re.escape(language)}\n(.*?)```", markdown, re.DOTALL)


def _ethevals_commands(markdown: str) -> list[list[str]]:
    """Extract every `uv run ethevals ...` invocation from shell blocks and inline code."""
    commands = []
    for block in _code_blocks(markdown, "sh"):
        joined = re.sub(r"\\\n\s*", " ", block)
        for line in joined.splitlines():
            line = line.split("#", 1)[0].strip()
            if line.startswith("uv run ethevals "):
                commands.append(line.removeprefix("uv run ethevals "))
    for inline in re.findall(r"`(uv run ethevals [^`]+)`", markdown):
        commands.append(inline.removeprefix("uv run ethevals "))
    parsed = []
    for command in commands:
        concrete = command
        for token, value in PLACEHOLDERS.items():
            concrete = concrete.replace(token, value)
        assert not re.search(r"<[^>\s]+>", concrete), f"Unreplaced placeholder in guide command: {concrete}"
        parsed.append(shlex.split(concrete))
    return parsed


def _load_guide_job(tmp_path: Path):
    yaml_blocks = _code_blocks(GUIDE.read_text(), "yaml")
    assert len(yaml_blocks) == 1, "Expected one canonical local-model.yaml example in the guide"
    sample_config = tmp_path / "local-model.yaml"
    sample_config.write_text(yaml_blocks[0])
    return sample_config, load_job(sample_config)


def _rewrite_plan_command(argv: list[str], *, config: Path | None, workdir: Path) -> list[str]:
    executable = []
    skip = False
    for token in argv:
        if skip:
            skip = False
            continue
        if token == "--config" and config is not None:
            executable.extend(["--config", str(config)])
            skip = True
        elif token == "--rows":
            executable.extend(["--rows", str(workdir / "rows.jsonl")])
            skip = True
        elif token == "--output":
            executable.extend(["--output", str(workdir)])
            skip = True
        else:
            executable.append(token)
    return executable


def test_run_evals_locally_yaml_matches_board_settings(tmp_path):
    """The guide's sample config must stay compatible with the runner and job.yaml OpenCode/judge pins.

    Catches stale Harbor/OpenCode versions, renamed modes, changed judge identity,
    or missing OpenCode websearch/output-cap/models.dev overrides that no other runner test checks.
    """
    _, guide_job = _load_guide_job(tmp_path)
    board_job = load_job()

    assert set(guide_job.modes) <= set(board_job.modes)
    assert guide_job.judge.identity() == board_job.judge.identity()

    board_opencode = [agent for agent in board_job.agents.values() if agent.harness == "opencode"]
    assert board_opencode
    board_versions = {agent.version for agent in board_opencode}
    board_exa_flags = {agent.env.get("OPENCODE_ENABLE_EXA") for agent in board_opencode}
    board_output_caps = {agent.env.get("OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX") for agent in board_opencode}

    guide_opencode = [agent for agent in guide_job.agents.values() if agent.harness == "opencode"]
    assert guide_opencode, "Guide config must include an OpenCode agent"
    for agent in guide_opencode:
        assert agent.version in board_versions
        assert agent.env.get("OPENCODE_ENABLE_EXA") in board_exa_flags
        assert agent.env.get("OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX") in board_output_caps
        providers = agent.kwargs["opencode_config"]["provider"]
        models = [model for provider in providers.values() for model in provider.get("models", {}).values()]
        assert models, "OpenCode config must declare explicit model metadata"
        for model in models:
            assert model.get("tool_call") is True
            assert isinstance(model.get("reasoning"), bool)
            assert model["limit"]["context"] > 0
            assert model["limit"]["output"] > 0


@pytest.mark.parametrize("document", [GUIDE, SKILL], ids=["guide", "skill"])
def test_run_evals_locally_commands_pointers_and_smoke_plans(tmp_path, document):
    """Documented Harbor/runner commands, repo pointers, isolated --rows flags, and smoke plans must stay valid.

    The guide and the skill repeat the core commands, so each is checked on its own.
    Catches stale Harbor pins, missing HF task names, removed Harbor or runner CLI flags, moved task folders or runner/site files,
    renamed board agent keys, or omitted --rows isolation (which would duplicate results/rows.jsonl on publish).
    """
    markdown = document.read_text()
    sample_config, guide_job = _load_guide_job(tmp_path)
    board_job = load_job()

    harbor_pins = re.findall(r"harbor==([0-9]+\.[0-9]+\.[0-9]+)", markdown)
    assert harbor_pins, "Guide must pin the Harbor version matching job.yaml"
    assert set(harbor_pins) == {board_job.harbor_version}

    hf_tasks = re.findall(r"--include-task-name\s+([a-z0-9-]+)", markdown)
    assert hf_tasks, "Guide must include at least one direct Harbor --include-task-name example"
    for slug in hf_tasks:
        assert (ROOT / "tasks" / slug / "task.toml").is_file(), f"Missing HF task in guide: {slug}"

    harbor_flags = {flag for parameter in get_command(harbor_app).commands["run"].params for flag in parameter.opts}
    harbor_runs = [block for block in re.sub(r"\\\n\s*", " ", "\n".join(_code_blocks(markdown, "sh"))).splitlines() if block.startswith("harbor run ")]
    assert harbor_runs, "Guide must include a harbor run command"
    for command in harbor_runs:
        assert set(re.findall(r"--[a-z-]+", command)) <= harbor_flags, f"Unknown Harbor flag in guide: {command}"

    commands = _ethevals_commands(markdown)
    assert commands, "Guide must include uv run ethevals commands"

    parsed = []
    for argv in commands:
        if argv == ["--help"]:
            continue
        _, args = parse_args(argv)
        active_job = guide_job if getattr(args, "config", None) else board_job
        if getattr(args, "modes", None):
            assert set(args.modes) <= set(active_job.modes), f"Invalid modes in {argv}"
        if getattr(args, "agents", None):
            assert set(args.agents) <= set(active_job.agents), f"Unknown agent key in {argv}"
        if getattr(args, "tasks", None):
            for task_path in args.tasks:
                assert (ROOT / task_path / "task.toml").is_file(), f"Missing task folder in guide: {task_path}"
        if args.command in {"plan", "run"}:
            # Local plan/run commands must isolate --rows inside --output so publish-logs never duplicates results/rows.jsonl.
            assert args.rows == args.output / "rows.jsonl", f"Expected isolated --rows in {argv}"
        parsed.append((argv, args))

    # Every concrete repo file or folder path cited in backticks or GitHub main links must exist.
    refs = set(re.findall(r"`([A-Za-z0-9_./-]+)`", markdown))
    refs.update(re.findall(r"https://github\.com/BuidlGuidl/ethevals/blob/main/([A-Za-z0-9_./-]+)", markdown))
    for ref in refs:
        if ref.startswith(POINTER_PREFIXES) and "*" not in ref and "<" not in ref:
            assert (ROOT / ref).exists(), f"Missing repo path referenced in guide: {ref}"

    # Verify Path A (subscription / job.yaml) smoke plan executes cleanly.
    sub_smoke_plan = next(
        (argv for argv, args in parsed if args.command == "plan" and not args.config and args.agents and args.tasks and args.n_attempts == 1),
        None,
    )
    sub_smoke_run = next(
        (argv for argv, args in parsed if args.command == "run" and not args.config and args.agents and args.tasks and args.n_attempts == 1),
        None,
    )
    assert sub_smoke_plan is not None, "Guide must include a 1-attempt subscription smoke plan command"
    assert sub_smoke_run is not None, "Guide must include a 1-attempt subscription smoke run command"

    sub_result = in_process(
        "-m", "ethevals.cli", *_rewrite_plan_command(sub_smoke_plan, config=None, workdir=tmp_path / "sub-smoke")
    )
    assert sub_result.returncode == 0, sub_result.stderr
    sub_plan = json.loads(sub_result.stdout)
    assert len(sub_plan["missing"]) == 1
    assert sub_plan["deferred"] == []
    assert sub_plan["worst_case_usd"] == 0.0

    if document == SKILL:
        return  # The skill sends local-model.yaml to the guide.

    # Verify Path B (local-model.yaml) smoke plan executes cleanly.
    local_smoke_plan = next(
        (argv for argv, args in parsed if args.command == "plan" and args.config and args.tasks and args.n_attempts == 1),
        None,
    )
    local_smoke_run = next(
        (argv for argv, args in parsed if args.command == "run" and args.config and args.tasks and args.n_attempts == 1),
        None,
    )
    assert local_smoke_plan is not None, "Guide must include a 1-attempt local-model.yaml smoke plan command"
    assert local_smoke_run is not None, "Guide must include a 1-attempt local-model.yaml smoke run command"

    local_result = in_process(
        "-m", "ethevals.cli", *_rewrite_plan_command(local_smoke_plan, config=sample_config, workdir=tmp_path / "local-smoke")
    )
    assert local_result.returncode == 0, local_result.stderr
    local_plan = json.loads(local_result.stdout)
    assert len(local_plan["missing"]) == 2
    assert local_plan["deferred"] == []
    assert local_plan["worst_case_usd"] == 0.0
