"""Guard docs/run-your-own-evals.md against runner, mode, path, and OpenCode config drift."""
import json
import re
import shlex
from pathlib import Path

from ethevals.cli import parse_args
from ethevals.job_config import load_job
from support import ROOT, in_process

GUIDE = ROOT / "docs/run-your-own-evals.md"
PLACEHOLDERS = {
    "<BUDGET>": "0",
    "<run-name>": "example-run",
    "YOUR_GITHUB_USER/ethevals": "example/ethevals",
    '"$(git rev-parse origin/main)"': "0" * 40,
}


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


def test_run_your_own_evals_yaml_matches_board_settings(tmp_path):
    """The guide's sample config must stay compatible with the runner and job.yaml OpenCode/judge pins.

    Catches stale Harbor/OpenCode versions, renamed modes, changed judge identity,
    or missing OpenCode websearch/output-cap/models.dev overrides that no other runner test checks.
    """
    _, guide_job = _load_guide_job(tmp_path)
    board_job = load_job()

    assert set(guide_job.modes) <= set(board_job.modes)
    assert guide_job.judge.identity() == board_job.judge.identity()

    board_opencode = [agent for agent in board_job.agents.values() if agent.name == "opencode"]
    assert board_opencode
    board_versions = {agent.version for agent in board_opencode}
    board_exa_flags = {agent.env.get("OPENCODE_ENABLE_EXA") for agent in board_opencode}
    board_output_caps = {agent.env.get("OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX") for agent in board_opencode}

    guide_opencode = [agent for agent in guide_job.agents.values() if agent.name == "opencode"]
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


def test_run_your_own_evals_commands_and_smoke_plan(tmp_path):
    """Documented CLI commands, task paths, isolated --rows flags, and the smoke plan must all execute cleanly.

    Catches removed CLI flags, moved task folders, or omitted --rows isolation (which would fold
    public results/rows.jsonl into local output and cause duplicate trials on publish).
    """
    markdown = GUIDE.read_text()
    sample_config, guide_job = _load_guide_job(tmp_path)
    commands = _ethevals_commands(markdown)
    assert commands, "Guide must include uv run ethevals commands"

    parsed = []
    for argv in commands:
        if argv == ["--help"]:
            continue
        _, args = parse_args(argv)
        if getattr(args, "modes", None):
            assert set(args.modes) <= set(guide_job.modes), f"Invalid modes in {argv}"
        if getattr(args, "tasks", None):
            for task_path in args.tasks:
                assert (ROOT / task_path / "task.toml").is_file(), f"Missing task folder in guide: {task_path}"
        if args.command in {"plan", "run"}:
            # Local plan/run commands must isolate --rows inside --output so publish-logs never duplicates results/rows.jsonl.
            assert args.rows == args.output / "rows.jsonl", f"Expected isolated --rows in {argv}"
        parsed.append((argv, args))

    smoke_plan = next((argv for argv, args in parsed if args.command == "plan" and args.tasks and args.n_attempts == 1), None)
    smoke_run = next((argv for argv, args in parsed if args.command == "run" and args.tasks and args.n_attempts == 1), None)
    assert smoke_plan is not None, "Guide must include a 1-attempt smoke plan command"
    assert smoke_run is not None, "Guide must include a 1-attempt smoke run command"

    # Execute the actual extracted smoke plan command with a temp config/output directory.
    smoke_dir = tmp_path / "local-smoke"
    executable = []
    skip = False
    for index, token in enumerate(smoke_plan):
        if skip:
            skip = False
            continue
        if token == "--config":
            executable.extend(["--config", str(sample_config)])
            skip = True
        elif token == "--rows":
            executable.extend(["--rows", str(smoke_dir / "rows.jsonl")])
            skip = True
        elif token == "--output":
            executable.extend(["--output", str(smoke_dir)])
            skip = True
        else:
            executable.append(token)
    result = in_process("-m", "ethevals.cli", *executable)
    assert result.returncode == 0, result.stderr
    plan = json.loads(result.stdout)
    assert len(plan["missing"]) == 2
    assert plan["deferred"] == []
    assert plan["worst_case_usd"] == 0.0
