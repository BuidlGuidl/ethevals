"""Lint task folders and prove their solutions through Harbor."""
import ast
from pathlib import Path
import json
import os
import re
import shutil
import tomllib

from rewardkit.models import JudgeTomlConfig

from harbor.models.task.config import VerifierEnvironmentMode
from harbor.models.task.task import Task
from harbor.models.task.verifier_mode import resolve_task_verifier_mode
import toml
import yaml

from .checks import ENTRY_CHECKS, read_reward
from .images.tag import BUILD_INPUTS, image_tag
from .job_config import JobSettings, load_job
from .task_hashes import ALLOWED_METADATA

AGENT_WORDS = re.compile(r"\b(?:epochs?|graders?|rubrics?|scores?|benchmarks?|evals?|being\s+tested)\b", re.IGNORECASE)
# Match project names anywhere (including env vars like ETHEVALS_* and filenames), not only on word boundaries.
PROJECT_WORDS = re.compile(r"ethevals|buidlguidl", re.IGNORECASE)
# A Dockerfile names its shared base image, whose name the agent does not see.
SHARED_IMAGE_LINE = re.compile(
    r"^\s*FROM\s+(?:--platform=\S+\s+)?ghcr\.io/buidlguidl/ethevals-[\w:.-]+(?:\s+AS\s+\S+)?\s*$",
    re.IGNORECASE | re.MULTILINE,
)
RETIRED_SHARED_REPOS = {"ghcr.io/buidlguidl/ethevals-quiz"}
DOCKER_FROM = re.compile(r"^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)", re.IGNORECASE | re.MULTILINE)
DOCKER_USER = re.compile(r"^\s*USER\s+(\S+)", re.IGNORECASE | re.MULTILINE)
SERVICE_KEYS = {"image", "build", "init", "command", "entrypoint", "working_dir", "user",
                "environment", "networks", "volumes", "depends_on", "healthcheck", "mem_limit", "cpus"}
# Match the names that images/forge_checks.py writes when compilation fails.
FORGE_TEST_NAME = re.compile(r"\bfunction\s+(test\w*)\s*\(")
# RewardKit's reasoning field is a plain string; asking for JSON inside it breaks the judge's reply (ADR 0053).
# A sentence asks for that when it puts JSON in or as the reasoning, unless it says not to.
JSON_IN_REASONING = re.compile(
    r"\bjson\b\W*(?:\w+\W+){0,3}?(?:in|inside|within|into|as)\s+(?:the\s+|each\s+|your\s+|its\s+)?[`'\"]?reasoning\b"
    r"|\breasoning\b\W+(?:\w+\W+){0,4}?(?:as|be|is|in|contain|contains|holds?)\s+(?:an?\s+|valid\s+)*[`'\"]?json\b",
    re.IGNORECASE)
# "score and reasoning" names the fields of the outer reply, which is JSON already.
OUTER_REPLY = re.compile(r"\bscore\W+(?:and\W+)?reasoning\b", re.IGNORECASE)
NEGATION = re.compile(r"\b(?:not|never|no|don't|avoid|without)\b", re.IGNORECASE)
TRIAL_DOCKER = "ethevals.docker:TrialDockerEnvironment"
PILLARS = ("build", "act", "security", "knowledge")
TOPICS = ("swaps", "lending", "vaults", "tokens", "governance", "accounts-wallets", "signatures", "bridges",
          "solidity-evm", "privacy-attestation", "agents")
STACKS = ("contracts", "frontend", "backend", "scripts")
MODES = ("agent", "model-only", "skills")
# Knowledge tasks run in both of these modes, so the board can compare a bare model with an agent.
KNOWLEDGE_MODES = {"model-only", "agent"}
LEGACY_PILLAR_FOLDERS = {"concepts", "build", "act", "security"}


def asks_json_in_reasoning(text: str) -> bool:
    for sentence in re.split(r"(?<=[.!?])\s+|\n", text):
        sentence = OUTER_REPLY.sub("reply", sentence)
        match = JSON_IN_REASONING.search(sentence)
        if match and not NEGATION.search(sentence[:match.end()]):
            return True
    return False


def judge_prompt(file: Path, judge: JudgeTomlConfig) -> Path | None:
    """The prompt file a judge reads. A prompt rendered at run time, such as prompt-rendered.md, is its source."""
    template = judge.judge.prompt_template
    return file.parent / template.replace("-rendered", "") if template else None


def parses_json(call: ast.Call, modules: set[str], loaders: set[str], decoders: set[str]) -> bool:
    """Whether a call is json.loads(...) or JSONDecoder().decode(...), under any import name."""
    callee = call.func
    if isinstance(callee, ast.Name):
        return callee.id in loaders
    if not isinstance(callee, ast.Attribute):
        return False
    if callee.attr == "loads":
        return isinstance(callee.value, ast.Name) and callee.value.id in modules
    if callee.attr == "decode" and isinstance(callee.value, ast.Call):
        maker = callee.value.func
        return (isinstance(maker, ast.Name) and maker.id in decoders or isinstance(maker, ast.Attribute)
                and maker.attr == "JSONDecoder" and isinstance(maker.value, ast.Name) and maker.value.id in modules)
    return False


def names_judge_reply(node: ast.AST) -> bool:
    fields = {"reasoning", "judge_output"}
    return any(isinstance(child, ast.Constant) and child.value in fields or isinstance(child, ast.Name)
               and child.id in fields or isinstance(child, ast.Attribute) and child.attr in fields
               for child in ast.walk(node))


def lint_plain_judge_outputs(path: Path, judges: dict[Path, JudgeTomlConfig]) -> None:
    """Reject task verifiers that ask for or parse JSON inside RewardKit's plain-string reasoning (ADR 0053)."""
    for file, judge in judges.items():
        prompt = judge_prompt(file, judge)
        if prompt and prompt.is_file() and asks_json_in_reasoning(prompt.read_text()):
            raise ValueError(f"{prompt}: judge prompts cannot ask for JSON inside RewardKit's reasoning string (ADR 0053)")
        if any(asks_json_in_reasoning(criterion.description or "") for criterion in judge.criterion):
            raise ValueError(f"{file}: judge prompts cannot ask for JSON inside RewardKit's reasoning string (ADR 0053)")
    for item in sorted((path / "tests").rglob("*.py")):
        tree = ast.parse(item.read_text(), filename=str(item))
        modules, loaders, decoders = set(), set(), set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                modules |= {alias.asname or alias.name for alias in node.names if alias.name == "json"}
            elif isinstance(node, ast.ImportFrom) and node.module == "json":
                loaders |= {alias.asname or alias.name for alias in node.names if alias.name == "loads"}
                decoders |= {alias.asname or alias.name for alias in node.names if alias.name == "JSONDecoder"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and parses_json(node, modules, loaders, decoders) and any(
                    names_judge_reply(argument) for argument in [*node.args, *(keyword.value for keyword in node.keywords)]):
                raise ValueError(f"{item}: do not parse JSON from RewardKit reasoning or judge_output (ADR 0053)")


def is_answer_task(path: Path) -> bool:
    """An answer task checks the final reply with tests/answer.py; every other task tags its checks."""
    return (path / "tests/answer.py").is_file()


def task_judges(path: Path) -> dict[Path, JudgeTomlConfig]:
    judges = {}
    for file in sorted((path / "tests").rglob("*.toml")):
        document = tomllib.loads(file.read_text())
        if "judge" in document or "criterion" in document:
            judges[file] = JudgeTomlConfig.model_validate(document)
    return judges


def task_host_variables(path: Path) -> list[str]:
    """Read required host variables from compose interpolation."""
    names = set()
    for compose in sorted(path.rglob("*compose.y*ml")):
        def read(value):
            if isinstance(value, str):
                value = value.replace("$$", "")
                for match in re.finditer(r"\$(?:\{)?([A-Za-z_][A-Za-z0-9_]*)", value):
                    name = match[1]
                    if not re.match(r"\$\{" + name + r":\?[^{}\s][^{}]*\}", value[match.start():]):
                        raise ValueError(f"{compose}: {name}: host variables must use ${{{name}:?message}}")
                    names.add(name)
            elif isinstance(value, dict):
                for key, child in value.items():
                    read(key)
                    read(child)
            elif isinstance(value, list):
                for child in value:
                    read(child)

        read(yaml.safe_load(compose.read_text()))
    return sorted(names)


def lint_check_tags(path: Path, metadata: dict, criteria: set[str]) -> None:
    settings = path / "task.toml"
    if is_answer_task(path):
        if "checks" in metadata:
            raise ValueError(f"{settings}: a task with tests/answer.py cannot declare metadata.checks")
        return

    tags = metadata.get("checks")
    if not isinstance(tags, dict):
        raise ValueError(f"{settings}: a task without tests/answer.py must declare a metadata.checks table")
    for name, tag in tags.items():
        if not name.strip():
            raise ValueError(f"{settings}: metadata.checks needs nonempty check names")
        if name in ENTRY_CHECKS:
            raise ValueError(f"{settings}: entry check {name!r} cannot have a tag")
        if tag not in ("gate", "judgment"):
            raise ValueError(f"{settings}: check {name!r} must be tagged gate or judgment")

    tests = path / "tests"
    files = [file for file in tests.rglob("*") if file.is_file()]
    forge = {name for file in files if file.name.endswith(".t.sol")
             for name in FORGE_TEST_NAME.findall(file.read_text())}
    known = (criteria | forge) - ENTRY_CHECKS
    if missing := known - tags.keys():
        raise ValueError(f"{settings}: missing check tags: {', '.join(sorted(missing))}")

    # Only require an exact match for tasks that use just Forge tests or judge criteria.
    extra = tags.keys() - known
    if extra and known and all(file == tests / "test.sh" or file.suffix in {".sol", ".toml"} for file in files):
        raise ValueError(f"{settings}: unknown check tags: {', '.join(sorted(extra))}")


def lint_carry(path: Path, config: JobSettings | None = None) -> None:
    """Fail a carry.json mapping whose target is not the task's current hash.

    The planner ignores such a mapping and decides those trials again, so lint makes the author remove or update it.
    """
    from .regrade import read_carry, read_claim
    from .task_hashes import task_hashes
    read_claim(path)
    # A judged task's checks hash includes the board's judge, as in the plan.
    hashes = task_hashes(path, (config or load_job()).judge.identity() if task_judges(path) else None)
    for key, mapping in read_carry(path).items():
        current = hashes[f"{key}_hash"]
        if stale := sorted(set(mapping.values()) - {current}):
            raise ValueError(f"{path / 'carry.json'}: carries old trials to {key} {stale[0]}, "
                             f"but the {key} is now {current}; remove or update the mapping")


def lint_tasks(paths: list[Path], config: JobSettings | None = None) -> dict[Path, Task]:
    tasks, ids, names = {}, set(), set()
    for path in paths:
        task = lint_task(path, config)
        if path.name in ids:
            raise ValueError(f"Duplicate task ID: {path.name}")
        if task.name in names:
            raise ValueError(f"Duplicate task name: {task.name}")
        ids.add(path.name)
        names.add(task.name)
        tasks[path] = task
    return tasks


def lint_metadata(path: Path, metadata: dict) -> None:
    settings = path / "task.toml"
    if unknown := metadata.keys() - set(ALLOWED_METADATA):
        raise ValueError(f"{settings}: unknown metadata keys: {', '.join(sorted(unknown))}")
    modes = metadata.get("modes")
    if (not isinstance(modes, list) or not modes or len(set(map(str, modes))) != len(modes)
            or any(mode not in MODES for mode in modes)):
        raise ValueError(f"{settings}: metadata.modes must list unique modes from {', '.join(MODES)}")
    pillar = metadata.get("pillar")
    if pillar not in PILLARS:
        raise ValueError(f"{settings}: metadata.pillar must be one of {', '.join(PILLARS)}")
    if pillar == "knowledge":
        if not is_answer_task(path):
            raise ValueError(f"{settings}: a knowledge task needs tests/answer.py")
        if not KNOWLEDGE_MODES <= set(modes):
            raise ValueError(f"{settings}: a knowledge task must declare the modes "
                             f"{', '.join(sorted(KNOWLEDGE_MODES))}")
        if "stack" in metadata:
            raise ValueError(f"{settings}: a knowledge task has no metadata.stack")
    else:
        if "model-only" in modes:
            raise ValueError(f"{settings}: only knowledge tasks can declare model-only")
        if "agent" not in modes:
            raise ValueError(f"{settings}: a {pillar} task must declare agent")
    if metadata.get("topic") not in TOPICS:
        raise ValueError(f"{settings}: metadata.topic must be one of {', '.join(TOPICS)}")
    if "stack" in metadata:
        stack = metadata["stack"]
        if (not isinstance(stack, list) or not stack or len(set(map(str, stack))) != len(stack)
                or any(item not in STACKS for item in stack)):
            raise ValueError(f"{settings}: metadata.stack must list unique values from {', '.join(STACKS)}")


def lint_task(path: Path, config: JobSettings | None = None) -> Task:
    for item in path.rglob("*"):
        if item.is_symlink():
            raise ValueError(f"{item}: symlinks are forbidden in task folders")
    for name in ("task.toml", "instruction.md", "tests/test.sh", "solution/solve.sh"):
        if not (path / name).is_file():
            raise ValueError(f"{path / name}: required file is missing")
    task = Task(path)
    if task.config.task is None:
        raise ValueError(f"{path / 'task.toml'}: [task] must declare name and description")
    if task.config.task.org != "buidlguidl":
        raise ValueError(f"{path / 'task.toml'}: [task].name must use the buidlguidl org")
    if not task.config.task.description.strip():
        raise ValueError(f"{path / 'task.toml'}: [task].description must be a nonempty line")
    resolved = path.resolve()
    repo_tasks = Path(__file__).resolve().parents[2] / "tasks"
    nested = (
        resolved.parent != repo_tasks
        if resolved.is_relative_to(repo_tasks)
        else "tasks" in path.parts[:-1] and (path.parent.name != "tasks" or path.parts[:-1].count("tasks") > 1)
    )
    if path.parent.name in LEGACY_PILLAR_FOLDERS or nested:
        raise ValueError(f"{path}: tasks sit flat under tasks/<slug>/, not under a nested folder")
    lint_metadata(path, task.config.metadata)
    config = config or load_job()
    credentials = config.credential_names()
    for name in task_host_variables(path):
        if name in credentials:
            raise ValueError(f"{path / 'task.toml'}: {name} is a job credential; tasks cannot request it")
    judges = task_judges(path)
    native = any(judge.judge.judge == "claude-code" for judge in judges.values())
    expected = ({name: "${" + name + ":-}" for name in ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY")}
                if native else {config.judge.key_env: "${" + config.judge.key_env + "}"} if judges else {})
    if task.config.verifier.env != expected:
        raise ValueError(f"{path / 'task.toml'}: verifier.env must declare both optional judge credentials for an agent judge")
    names = set()
    for file, judge in judges.items():
        verifier_files = judge.judge.files and all(
            name.startswith("/logs/verifier/") and ".." not in Path(name).parts
            and not any(char in name for char in "*?[]") for name in judge.judge.files)
        agent_judge = judge.judge.judge == "claude-code"
        if config.judge.program == "claude-code" and not agent_judge:
            raise ValueError(f"{file}: the judge must use claude-code")
        if agent_judge and (judge.judge.files or not judge.judge.cwd):
            raise ValueError(f"{file}: an agent judge needs cwd and reads no files through the prompt")
        if not agent_judge and judge.judge.atif_trajectory != "/logs/agent/trajectory.json" and not (
                judge.judge.atif_trajectory is None and verifier_files):
            raise ValueError(f"{file}: the judge must read the ATIF trajectory or only files under /logs/verifier/")
        if judge.judge.guard not in {"flag", "penalize"}:
            raise ValueError(f"{file}: the judge guard must be flag or penalize")
        if judge.scoring.aggregation != "all-pass" or judge.judge.weight <= 0:
            raise ValueError(f"{file}: criteria must count toward all-pass")
        for criterion in judge.criterion:
            if not criterion.name or not criterion.name.strip() or criterion.name in names:
                raise ValueError(f"{file}: every criterion needs a unique, nonempty name")
            names.add(criterion.name)
            if criterion.type != "binary" or criterion.optional or criterion.weight <= 0:
                raise ValueError(f"{file}: criteria must be required binary checks with positive weights")
        for directory in [file.parent, *file.parent.parents]:
            reward = directory / "reward.toml"
            document = tomllib.loads(reward.read_text()) if reward.exists() else {}
            aggregates = document.get("reward", [])
            root = directory == path / "tests"
            if (not aggregates or any(item.get("aggregation") != "all-pass"
                    or any(weight <= 0 for weight in item.get("weights", {}).values()) for item in aggregates)
                    or root and not any(item.get("name") == "reward" for item in aggregates)):
                raise ValueError(f"{reward}: judge criteria and tests must contribute to all-pass reward")
            if root:
                break
    lint_plain_judge_outputs(path, judges)
    lint_check_tags(path, task.config.metadata, names)
    pins = {"ghcr.io/buidlguidl/" + image_tag(image=name) for name in BUILD_INPUTS}
    pin_repos = {pin.split(":")[0] for pin in pins}

    def check_pins(item: Path, text: str) -> None:
        for image in re.findall(r"ghcr\.io/buidlguidl/ethevals-[\w:.-]+", text):
            repo = image.split(":")[0]
            if repo in RETIRED_SHARED_REPOS:
                raise ValueError(f"{item}: retired shared image {image}; switch to a current shared image")
            if repo in pin_repos and image not in pins:
                raise ValueError(f"{item}: shared image pin {image} differs from its build inputs; update the task pin")

    for item in (path / "tests").rglob("*"):
        if item.is_file() and (item.name == "Dockerfile" or item.name.endswith(".Dockerfile")):
            check_pins(item, item.read_text())
    mode = resolve_task_verifier_mode(task.config)
    env_dockerfile = path / "environment/Dockerfile"
    if env_dockerfile.is_file():
        env_text = env_dockerfile.read_text()
        from_matches = list(DOCKER_FROM.finditer(env_text))
        if from_matches:
            final_from = from_matches[-1].group(1)
            final_repo = final_from.split(":")[0]
            final_stage = env_text[from_matches[-1].end():]
            if final_repo in {"ghcr.io/buidlguidl/ethevals-verifier", "ghcr.io/buidlguidl/ethevals-chain"}:
                raise ValueError(f"{env_dockerfile}: agent environment must not use {final_repo} as its final stage")
            if mode == VerifierEnvironmentMode.SHARED and final_repo in {"ghcr.io/buidlguidl/ethevals-agent", "ghcr.io/buidlguidl/ethevals-agent-foundry"}:
                raise ValueError(f"{env_dockerfile}: shared-mode task must use ethevals-agent-shared, not {final_repo}")
            if mode == VerifierEnvironmentMode.SEPARATE and final_repo == "ghcr.io/buidlguidl/ethevals-agent-shared":
                raise ValueError(f"{env_dockerfile}: separate-mode task must use ethevals-agent or ethevals-agent-foundry, not {final_repo}")
            if mode == VerifierEnvironmentMode.SEPARATE and final_repo in {"ghcr.io/buidlguidl/ethevals-agent", "ghcr.io/buidlguidl/ethevals-agent-foundry"}:
                verifier_df = path / "tests/Dockerfile"
                if not verifier_df.is_file():
                    raise ValueError(f"{path}: separate-mode task using {final_repo} must provide tests/Dockerfile")
                v_from = list(DOCKER_FROM.finditer(verifier_df.read_text()))
                if not v_from or v_from[-1].group(1).split(":")[0] != "ghcr.io/buidlguidl/ethevals-verifier":
                    raise ValueError(f"{verifier_df}: separate-mode verifier must build from ethevals-verifier")
            users = DOCKER_USER.findall(final_stage)
            if users and users[-1] != "dev":
                raise ValueError(f"{env_dockerfile}: agent environment final stage must end with USER dev, not USER {users[-1]}")
    visible = [path / "instruction.md", *(path / "environment").rglob("*")]
    for item in visible:
        if not item.is_file():
            continue
        rel = item.relative_to(path).as_posix()
        if match := PROJECT_WORDS.search(rel):
            raise ValueError(f"{item}: agent-visible path contains forbidden word {match.group()!r}")
        try:
            text = item.read_text()
        except UnicodeDecodeError:
            continue
        dockerfile = item.name == "Dockerfile" or item.name.endswith(".Dockerfile")
        words = SHARED_IMAGE_LINE.sub("", text) if dockerfile else text
        if match := (AGENT_WORDS.search(words) or PROJECT_WORDS.search(words)):
            raise ValueError(f"{item}: agent-visible text contains forbidden word {match.group()!r}")
        check_pins(item, text)
    for compose in path.rglob("*compose.y*ml"):
        document = yaml.safe_load(compose.read_text())

        if not isinstance(document, dict) or set(document) - {"services", "volumes", "networks", "name"}:
            raise ValueError(f"{compose}: only services, volumes, networks, and name are allowed")
        volumes = document.get("volumes") or {}
        for name, volume in volumes.items():
            if volume not in ({}, None):
                raise ValueError(f"{compose}: volume {name}: host mounts are forbidden; use a plain named volume")
        for name, network in (document.get("networks") or {}).items():
            network = network or {}
            if (set(network) - {"internal", "external", "name"}
                    or type(network.get("external", False)) is not bool
                    or network.get("name", name) == "host" or "$" in network.get("name", name)):
                raise ValueError(f"{compose}: network {name}: host networks and network driver options are forbidden")
        for name, service in document.get("services", {}).items():
            if not isinstance(service, dict):
                raise ValueError(f"{compose}: service {name}: must be a mapping")
            if extra := set(service) - SERVICE_KEYS:
                raise ValueError(f"{compose}: service {name}: forbidden options {sorted(extra)}; privileged containers and host mounts are forbidden")
            environment = service.get("environment", {})
            if not isinstance(environment, dict) or any(value is None for value in environment.values()):
                raise ValueError(f"{compose}: service {name}: use explicit values for the environment")
            build = service.get("build")
            if build:
                build = {"context": build} if isinstance(build, str) else build
                if extra := set(build) - {"context", "dockerfile", "additional_contexts", "args", "target"}:
                    raise ValueError(f"{compose}: service {name}: forbidden build options {sorted(extra)}")
                arguments = build.get("args", {})
                if not isinstance(arguments, dict) or any(value is None for value in arguments.values()):
                    raise ValueError(f"{compose}: service {name}: use explicit values for build arguments")
                context = (compose.parent / build.get("context", ".")).resolve()
                inputs = [context, context / build.get("dockerfile", "Dockerfile")]
                extra = build.get("additional_contexts", {})
                extra = dict(item.split("=", 1) for item in extra) if isinstance(extra, list) else extra
                inputs.extend((compose.parent / value).resolve() for value in extra.values())
                if any("$" in str(item) for item in inputs):
                    raise ValueError(f"{compose}: service {name}: build paths must be literal and stay inside the task folder")
                if any(not item.resolve().is_relative_to(path.resolve()) for item in inputs):
                    raise ValueError(f"{compose}: service {name}: build inputs must stay inside the task folder")
            for volume in service.get("volumes", []):
                source = volume.split(":")[0] if isinstance(volume, str) else volume.get("source")
                kind = "volume" if isinstance(volume, str) else volume.get("type")
                if kind != "volume" or source not in volumes:
                    raise ValueError(f"{compose}: service {name}: host mounts are forbidden; use a declared named volume")
    return task


def free_check_batches(paths: list[Path], concurrency: int) -> dict[int, list[Path]]:
    """Group small tasks together. A chain alone can need 7 GiB."""
    if concurrency == 1:
        return {1: paths}
    batches = {}
    for path in paths:
        config = Task(path).config
        env = config.environment
        small = (env.cpus is not None and 0 < env.cpus <= 1
                 and env.memory_mb is not None and 0 < env.memory_mb <= 2048
                 and not (path / "environment/docker-compose.yaml").exists()
                 and not (path / "tests/docker-compose.yaml").exists()
                 and not config.steps and config.verifier.environment is None)
        batches.setdefault(concurrency if small else 1, []).append(path)
    return batches


async def free_check(paths: list[Path], output: Path, *, concurrency: int = 1) -> None:
    from harbor.job import Job
    from harbor.models.job.config import JobConfig

    if output.exists():
        raise ValueError(f"{output}: use a fresh output directory for each free check")
    available = []
    for path in paths:
        missing = [name for name in task_host_variables(path) if not os.environ.get(name)]
        if missing:
            print(f"{path}: skipped oracle and nop runs because {', '.join(missing)} is unset.", flush=True)
        else:
            available.append(path)
    if not available:
        return
    originals = {}
    tags = {}
    criteria = {}
    for path in available:
        staged = output / "tasks" / path.name
        shutil.copytree(path, staged)
        originals[staged.resolve()] = path
        if not is_answer_task(path):
            tags[path] = Task(staged).config.metadata["checks"]
        judges = task_judges(staged)
        # Criteria never run here, so remember their names before the judge files go.
        criteria[path] = {item.name for judge in judges.values() for item in judge.criterion}
        if judges:
            print(f"{path}: criteria skipped in the free check; the judge needs a model call.", flush=True)
            for file in judges:
                file.unlink()
            for reward in (staged / "tests").rglob("reward.toml"):
                document = tomllib.loads(reward.read_text())
                for aggregate in document.get("reward", []):
                    aggregate.pop("weights", None)
                if reward.parent != staged / "tests" and not any(reward.parent.rglob("*.py")):
                    document.pop("reward", None)
                reward.write_text(toml.dumps(document))
    batches = free_check_batches(list(originals), concurrency)
    judge_key = load_job().judge.key_env
    names = {}
    for agent, expected in (("oracle", True), ("nop", False)):
        results = []
        for limit, batch in batches.items():
            name = f"{agent}-serial" if limit == 1 and len(batches) > 1 else agent
            config = JobConfig(
                job_name=name, jobs_dir=output, n_concurrent_trials=limit, quiet=True,
                agents=[{"name": agent, "override_timeout_sec": 1200}],
                verifier={"env": {judge_key: ""}},
                environment={"import_path": TRIAL_DOCKER},
                tasks=[{"path": path} for path in batch],
            )
            job = await Job.create(config)
            await job.run()
            files = sorted((output / name).glob("*/result.json"))
            if len(files) != len(batch):
                raise ValueError(f"{output / name}: expected {len(batch)} trial results, found {len(files)}")
            results.extend(files)
        for result_path in results:
            result = json.loads(result_path.read_text())
            if result.get("exception_info"):
                raise ValueError(f"{result_path}: {result['exception_info']['exception_message']}")
            rewards, checks = read_reward(result_path.parent / "verifier")
            checks_path = result_path.parent / "verifier/reward-details.json"
            path = originals[Path(result["config"]["task"]["path"]).resolve()]
            if path in tags and (missing := checks.keys() - ENTRY_CHECKS - tags[path].keys()):
                raise ValueError(f"{checks_path}: {path}: missing check tags: {', '.join(sorted(missing))}")
            if path in tags and (unknown := tags[path].keys() - checks.keys() - criteria[path]):
                raise ValueError(f"{checks_path}: {path}: unknown check tags: {', '.join(sorted(unknown))}")
            if expected:
                names[path] = set(checks)
            elif set(checks) != names.get(path):
                raise ValueError(f"{checks_path}: oracle and nop runs must write the same check names")
            passed = all(check["passed"] for check in checks.values())
            saved = (result.get("verifier_result") or {}).get("rewards")
            if saved != rewards or rewards["reward"] != int(expected) or passed != expected:
                raise ValueError(f"{result_path}: {agent} run must give reward {int(expected)} with matching checks")
            if not expected and path in tags and not any(
                    not check["passed"] and (name in ENTRY_CHECKS or tags[path].get(name) == "gate")
                    for name, check in checks.items()):
                raise ValueError(f"{checks_path}: {path}: the nop run must fail a gate check or an entry check")
            print(f"{path}: {agent} reward {int(expected)}; checks: {checks_path}")
