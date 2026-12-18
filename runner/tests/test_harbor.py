from pathlib import Path
import json

import pytest
import yaml

from support import cli, in_process, task_folder


@pytest.fixture
def harbor_task(tmp_path):
    task = tmp_path / "concepts/question"
    (task / "environment").mkdir(parents=True)
    (task / "tests").mkdir()
    (task / "solution").mkdir()
    (task / "task.toml").write_text('schema_version = "1.3"\n[task]\nname = "buidlguidl/question"\ndescription = "Check a reply."\n[metadata]\npillar = "concepts"\n')
    (task / "instruction.md").write_text("What is the unit?\n")
    (task / "environment/Dockerfile").write_text("FROM debian:bookworm-slim\n")
    (task / "tests/test.sh").write_text("#!/bin/sh\nexit 0\n")
    (task / "solution/solve.sh").write_text("#!/bin/sh\nexit 0\n")
    (task / "tests/answer.py").write_text('TARGET = "wei"\n')
    return task


@pytest.mark.parametrize("field", ["name", "description"])
@pytest.mark.parametrize("value", [None, ""])
def test_task_lint_requires_package_name_and_description(harbor_task, field, value):
    from ethevals.cli import main

    settings = harbor_task / "task.toml"
    package = {"name": "buidlguidl/question", "description": "Check a reply."}
    if value is None:
        package.pop(field)
    else:
        package[field] = value
    settings.write_text('schema_version = "1.3"\n[metadata]\npillar = "concepts"\n[task]\n' + "".join(
        f"{key} = {json.dumps(item)}\n" for key, item in package.items()))
    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(harbor_task)])
    assert error.value.code == 2


def test_task_lint_requires_a_package_table(harbor_task):
    from ethevals.cli import main

    (harbor_task / "task.toml").write_text('schema_version = "1.3"\n[metadata]\npillar = "concepts"\n')

    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(harbor_task)])
    assert error.value.code == 2


def test_task_lint_rejects_host_mount(harbor_task):
    compose = harbor_task / "environment/docker-compose.yaml"
    compose.write_text('services:\n  main:\n    volumes: ["/tmp:/data"]\n')
    result = cli("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert "host mounts are forbidden" in result.stderr
    compose.write_text('services:\n  main:\n    volumes: ["data:/data"]\nvolumes:\n  data: {}\n')
    result = cli("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert (result.returncode, result.stdout) == (0, f"{harbor_task}: lint passed\n")


@pytest.mark.parametrize("kind,delete,timeout", [
    ("linux", True, "0"), ("linux", False, None), ("compose", True, None),
    ("windows", True, None), ("restricted", True, None)])
def test_only_disposable_single_containers_skip_the_docker_stop_wait(harbor_task, tmp_path, monkeypatch,
                                                                     kind, delete, timeout):
    import asyncio
    from unittest.mock import AsyncMock, Mock
    from harbor.environments.docker.docker import DockerEnvironment
    from harbor.environments.factory import EnvironmentFactory
    from harbor.models.task.config import NetworkMode, TaskOS
    from harbor.models.task.task import Task
    from harbor.models.trial.config import EnvironmentConfig
    from harbor.models.trial.paths import TrialPaths
    from ethevals.harbor_tasks import TRIAL_DOCKER

    if kind == "compose":
        (harbor_task / "environment/docker-compose.yaml").write_text("services:\n  main: {}\n  chain: {image: chain}\n")
    task = Task(harbor_task)
    env = task.config.environment
    if kind == "windows":
        env.os = TaskOS.WINDOWS
    if kind == "restricted":
        env.network_mode = NetworkMode.NO_NETWORK
        # Harbor probes the Docker host by running a container.
        monkeypatch.setattr(DockerEnvironment, "_egress_control_kernel_support", staticmethod(lambda: True))
    environment = EnvironmentFactory.create_environment_from_config(
        config=EnvironmentConfig(import_path=TRIAL_DOCKER), environment_dir=task.paths.environment_dir,
        environment_name=task.short_name, session_id="stop-test", trial_paths=TrialPaths(tmp_path / "trial"),
        task_env_config=env, network_policy=env.resolve_baseline())
    docker = AsyncMock(return_value=Mock(returncode=0, communicate=AsyncMock(return_value=(b"", b""))))
    monkeypatch.setattr(asyncio, "create_subprocess_exec", docker)
    asyncio.run(environment.stop(delete=delete))
    args = docker.call_args.args
    assert args[:2] == ("docker", "compose") and "down" in args
    assert ("--volumes" in args) == delete
    assert (args[args.index("--timeout") + 1] if "--timeout" in args else None) == timeout


def stub_free_check_jobs(monkeypatch, check_name="unit"):
    """Let Harbor prepare the jobs, then supply results in place of running Docker."""
    import asyncio
    from harbor.job import Job

    batches = []
    running = False

    async def run(job):
        nonlocal running
        assert not running, "Free-check jobs must not overlap."
        running = True
        await asyncio.sleep(0)  # Give any other scheduled job a chance to start.
        agent = job.config.agents[0].name
        names = sorted(task.path.name for task in job.config.tasks)
        batches.append((agent, job.config.n_concurrent_trials, names))
        reward = int(agent == "oracle")
        for task in job.config.tasks:
            folder = job.job_dir / task.path.name
            (folder / "verifier").mkdir(parents=True)
            (folder / "result.json").write_text(json.dumps({
                "config": {"task": {"path": str(task.path)}}, "verifier_result": {"rewards": {"reward": reward}}}))
            (folder / "verifier/reward.json").write_text(json.dumps({"reward": reward}))
            (folder / "verifier/reward-details.json").write_text(json.dumps({
                "reward": {"criteria": [{"name": check_name, "value": reward, "reasoning": "Matches."}]}}))
        running = False

    monkeypatch.setattr(Job, "run", run)
    return batches


@pytest.mark.parametrize("concurrency,expected", [
    (None, [(1, ["chain", "cpu", "large", "question", "resources", "small", "steps", "unbounded", "verifier"])]),
    ("4", [(1, ["chain", "cpu", "large", "resources", "steps", "unbounded", "verifier"]), (4, ["question", "small"])]),
])
def test_free_check_runs_small_tasks_together_and_leaves_sidecars_and_large_tasks_alone(
        tmp_path, monkeypatch, concurrency, expected):
    def task(name, cpus=1, memory=2048, extra=""):
        path = task_folder(tmp_path / name)
        path = path.rename(path.with_name(name))
        settings = (path / "task.toml").read_text().replace("buidlguidl/question", f"buidlguidl/{name}")
        if cpus is not None:
            settings += f"\n[environment]\ncpus = {cpus}\nmemory_mb = {memory}\n"
        (path / "task.toml").write_text(settings + extra)
        return path

    chain, verifier = task("chain"), task("verifier")
    for directory in [chain / "environment", verifier / "tests"]:
        (directory / "docker-compose.yaml").write_text("services:\n  main: {}\n  chain: {image: chain}\n")
    steps = task("steps", extra='\n[[steps]]\nname = "first"\n[[steps]]\nname = "second"\n')
    for name in ("first", "second"):
        directory = steps / "steps" / name
        directory.mkdir(parents=True)
        (directory / "instruction.md").write_text("Name a unit.\n")
    resources = task("resources", extra="\n[verifier.environment]\nmemory_mb = 4096\n")
    tasks = [task("small"), chain, verifier, steps, resources, task("large", memory=4096), task("cpu", cpus=2),
             task("unbounded", cpus=None), Path(__file__).parent / "fixtures/harbor/concepts/question"]
    batches = stub_free_check_jobs(monkeypatch)
    if concurrency is None:
        monkeypatch.delenv("ETHEVALS_FREE_CONCURRENCY", raising=False)
    else:
        monkeypatch.setenv("ETHEVALS_FREE_CONCURRENCY", concurrency)
    result = in_process("-m", "ethevals.cli", "free-check", "--output", tmp_path / "out", "--tasks", *tasks)
    assert result.returncode == 0, result.stdout + result.stderr
    assert sorted(batches) == [(agent, limit, names) for agent in ("nop", "oracle") for limit, names in expected]


@pytest.mark.parametrize("name", ["unit", " "])
def test_free_check_rejects_blank_check_names_like_board_rows(harbor_task, tmp_path, monkeypatch, name):
    import asyncio
    from ethevals.harbor_tasks import free_check

    stub_free_check_jobs(monkeypatch, name)
    if name.strip():
        asyncio.run(free_check([harbor_task], tmp_path / "out"))
        from ethevals.checks import read_reward
        assert read_reward(tmp_path / "out/nop/question/verifier") == (
            {"reward": 0}, {"unit": {"passed": False, "reason": "Matches."}})
    else:
        with pytest.raises(ValueError, match="Each check needs a name, boolean passed, and one-line reason.") as error:
            asyncio.run(free_check([harbor_task], tmp_path / "out"))
        assert str(tmp_path / "out/oracle/question/verifier/reward-details.json") in str(error.value)


@pytest.mark.parametrize("volume", [
    '"./data:/data"',
    '{type: bind, source: /tmp, target: /data}',
])
def test_task_lint_rejects_other_host_mount_forms(harbor_task, volume):
    (harbor_task / "environment/docker-compose.yaml").write_text(
        f"services:\n  main:\n    volumes: [{volume}]\n"
    )
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert "host mounts are forbidden" in result.stderr


def test_task_lint_rejects_privileged_container(harbor_task):
    (harbor_task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    image: debian:bookworm-slim\n    privileged: true\n"
    )
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert "service browser: forbidden options ['privileged']" in result.stderr


@pytest.mark.parametrize("key,value", [
    ("pid", "host"), ("network_mode", "host"), ("ipc", "host"),
    ("cap_add", ["SYS_PTRACE"]), ("devices", ["/dev/mem"]),
    ("security_opt", ["apparmor:unconfined"]), ("userns_mode", "host"),
    ("extends", "other.yaml"), ("volumes_from", ["other"]),
    ("env_file", "/etc/environment"), ("future_option", True),
])
def test_task_lint_rejects_service_options_outside_allowlist(harbor_task, key, value):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(
        yaml.safe_dump({"services": {"browser": {"image": "debian:bookworm-slim", key: value}}}))
    with pytest.raises(ValueError, match=f"service browser: forbidden options .*{key}"):
        lint_task(harbor_task)


@pytest.mark.parametrize("value", [
    "${HOST_SECRET}", "$HOST_SECRET", "${HOST_SECRET:-default}", "${HOST_SECRET?required}", "${HOST_SECRET:?}",
])
def test_task_lint_requires_compose_host_variables_to_fail_clearly_when_unset(harbor_task, value):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"environment": {"URL": value}}}}))
    with pytest.raises(ValueError, match="HOST_SECRET.*must use.*message"):
        lint_task(harbor_task)


def test_task_lint_accepts_declared_interpolation_and_container_dollars(harbor_task):
    from ethevals.cli import main

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({"services": {
        "browser": {"build": ".", "environment": {"URL": "${ARCHIVE_RPC_URL:?required}"},
                    "command": "echo $$CONTAINER_VAR"}}}))
    assert main(["lint", "--tasks", str(harbor_task)]) == 0


@pytest.mark.parametrize("environment", [["HOST_SECRET"], {"HOST_SECRET": None}])
def test_task_lint_rejects_implicit_host_environment(harbor_task, environment):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"environment": environment}}}))
    with pytest.raises(ValueError, match="explicit.*environment"):
        lint_task(harbor_task)


@pytest.mark.parametrize("network", [
    {"external": True, "name": "host"}, {"driver": "host"},
    {"external": True, "name": "${NETWORK_NAME:?Set the network}"},
])
def test_task_lint_rejects_host_network_definitions(harbor_task, network):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"networks": ["outside"]}}, "networks": {"outside": network}}))
    with pytest.raises(ValueError, match="network outside: host networks and network driver options are forbidden"):
        lint_task(harbor_task)


def test_task_lint_accepts_an_external_bridge(harbor_task):
    from ethevals.cli import main

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"networks": ["upstream"]}},
        "networks": {"upstream": {"external": True, "name": "task-upstream"}}}))
    assert main(["lint", "--tasks", str(harbor_task)]) == 0


def test_task_lint_accepts_all_real_tasks(capsys):
    from ethevals.cli import main

    paths = sorted((Path(__file__).resolve().parents[2] / "tasks").glob("*/*/task.toml"))
    assert main(["lint", "--tasks", *(str(path.parent) for path in paths)]) == 0
    assert capsys.readouterr().out == "".join(f"{path.parent}: lint passed\n" for path in paths)


def test_every_real_task_readme_quotes_its_instruction_and_names_every_check():
    import re
    from ethevals.harbor_tasks import task_judges

    for path in sorted((Path(__file__).resolve().parents[2] / "tasks").glob("*/*/task.toml")):
        task = path.parent
        readme = (task / "README.md").read_text()
        sections = re.findall(r"^## (.+)$", readme, re.MULTILINE)
        assert readme.startswith("# "), task
        assert sections in (["The instruction", "What it touches", "The checks", "Why it matters"],
                            ["The instruction", "What it touches", "The checks", "Why it matters", "Notes"]), task
        section = readme.split("## The instruction\n\n", 1)[1].split("\n## ", 1)[0].rstrip("\n") + "\n"
        fenced = re.fullmatch(r"```text\n(.*?)```\n", section, re.DOTALL)
        if fenced:
            quoted = fenced[1]
        else:
            lines = section.splitlines()
            assert lines and all(line.startswith(">") for line in lines), f"{task}/README.md: the instruction is neither a blockquote nor a text block"
            quoted = "".join(line.removeprefix(">").removeprefix(" ") + "\n" for line in lines)
        assert quoted == (task / "instruction.md").read_text(), f"{task}/README.md: the quoted instruction differs from instruction.md"
        tests = task / "tests"
        names = set(re.findall(r"\bfunction (test\w*)\(", "".join(file.read_text() for file in tests.glob("*.t.sol"))))
        names |= {"compile"} if names else set()
        names |= set(re.findall(r'\bname="(\w+)"', "".join(file.read_text() for file in tests.glob("*.py"))))
        names |= {criterion.name for judge in task_judges(task).values() for criterion in judge.criterion}
        table = readme.split("\n## The checks\n", 1)[1].split("\n## ", 1)[0]
        missing = {name for name in names if f"| `{name}` |" not in table}
        assert names and not missing, f"{task}/README.md: the checks table leaves out {sorted(missing)}"


@pytest.mark.parametrize("credential",["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CODEX_AUTH_JSON", "CUSTOM_PROVIDER_KEY"])
def test_task_cannot_interpolate_a_job_credential_in_compose(harbor_task, tmp_path, capsys, credential):
    from ethevals.cli import main
    from ethevals.job_config import load_job

    config = load_job().model_dump(mode="json")
    config["agents"]["codex-gpt-6.1-sol"]["env"]["CUSTOM_PROVIDER_KEY"] = "${CUSTOM_PROVIDER_KEY:-}"
    job = tmp_path / "job.json"
    import json
    job.write_text(json.dumps(config))
    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"environment": {"LEAK": "${" + credential + ":?Set the key}"}}}}))
    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(harbor_task), "--config", str(job)])
    assert error.value.code == 2
    assert f"{credential} is a job credential" in capsys.readouterr().err
    # The job config, rather than a fixed denylist, owns credential names.
    config["agents"]["codex-gpt-6.1-sol"]["env"].pop("CUSTOM_PROVIDER_KEY")
    job.write_text(json.dumps(config))
    if credential.startswith("CUSTOM_"):
        assert main(["lint", "--tasks", str(harbor_task), "--config", str(job)]) == 0


def test_task_cannot_declare_the_default_judge_key(harbor_task, capsys):
    from ethevals.cli import main

    (harbor_task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    environment:\n      KEY: ${ANTHROPIC_API_KEY:?Set the key}\n")
    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(harbor_task)])
    assert error.value.code == 2
    assert "ANTHROPIC_API_KEY is a job credential" in capsys.readouterr().err


def test_task_lint_requires_the_declared_pillar_to_match_the_folder(tmp_path):
    from ethevals.cli import main

    task = task_folder(tmp_path)
    settings = task / "task.toml"
    settings.write_text(settings.read_text().replace('pillar = "concepts"', 'pillar = "build"'))
    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(task)])
    assert error.value.code == 2
    settings.write_text(settings.read_text().replace('pillar = "build"', 'pillar = "concepts"'))
    assert main(["lint", "--tasks", str(task)]) == 0


@pytest.mark.parametrize("build", [
    "../../shared",
    '{context: ., dockerfile: ../../Dockerfile}',
    '{context: ., additional_contexts: {files: ../../shared}}',
    '{context: ., additional_contexts: [files=../../shared]}',
])
def test_task_lint_keeps_build_inputs_inside_the_folder(harbor_task, build):
    compose = harbor_task / "environment/docker-compose.yaml"
    compose.write_text(f"services:\n  main:\n    build: {build}\n")
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert "build inputs must stay inside the task folder" in result.stderr
    compose.write_text("services:\n  main:\n    build: .\n")
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert (result.returncode, result.stdout) == (0, f"{harbor_task}: lint passed\n")


@pytest.mark.parametrize("options", [
    {"privileged": True}, {"network": "host"}, {"entitlements": ["security.insecure"]},
    {"ssh": ["default"]}, {"secrets": ["host-secret"]},
])
def test_task_lint_rejects_build_options_that_expose_the_host(harbor_task, options):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"build": {"context": ".", **options}}}}))
    with pytest.raises(ValueError, match="forbidden build options"):
        lint_task(harbor_task)


@pytest.mark.parametrize("arguments", [["HOST_SECRET"], {"HOST_SECRET": None}])
def test_task_lint_rejects_implicit_host_build_arguments(harbor_task, arguments):
    from ethevals.harbor_tasks import lint_task

    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"build": {"context": ".", "args": arguments}}}}))
    with pytest.raises(ValueError, match="explicit values for build arguments"):
        lint_task(harbor_task)


def test_task_lint_rejects_interpolation_in_build_paths(harbor_task, monkeypatch):
    from ethevals.harbor_tasks import lint_task

    monkeypatch.setenv("BUILD_ROOT", "/")
    (harbor_task / "environment/docker-compose.yaml").write_text(yaml.safe_dump({
        "services": {"browser": {"build": {"context": "${BUILD_ROOT:?Set the path}"}}}}))
    with pytest.raises(ValueError, match="build paths must be literal"):
        lint_task(harbor_task)


@pytest.mark.parametrize("name, text, word", [
    ("instruction.md", "This is an eval.\n", "eval"),
    ("environment/README.md", "This is an eval.\n", "eval"),
    # The project's name leads an agent with the web to the task's own tests and solution.
    ("instruction.md", "Our team at BuidlGuidl needs this.\n", "BuidlGuidl"),
    ("environment/setup/foundry.toml", 'remappings = ["ethevals/=/opt/solidity/lib/"]\n', "ethevals"),
    # Project names inside identifiers (such as ETHEVALS_* env vars) still leak the repo name.
    ("environment/Dockerfile", "FROM debian:bookworm-slim\nENV ETHEVALS_RPC=1\n", "ETHEVALS"),
    # Only real Dockerfiles get the shared-image FROM exemption, never plain text files.
    ("environment/Dockerfile.example.md", "FROM ghcr.io/buidlguidl/ethevals-chain:inputs-0000000000000000\n", "buidlguidl"),
    # Only the FROM line that pins a shared image may name it; any other Dockerfile line counts.
    ("environment/Dockerfile", "FROM debian:bookworm-slim\nLABEL source=github.com/buidlguidl/tools\n", "buidlguidl"),
])
def test_task_lint_rejects_test_words_in_agent_text(harbor_task, name, text, word):
    (harbor_task / name).parent.mkdir(parents=True, exist_ok=True)
    (harbor_task / name).write_text(text)
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert f"{name}: agent-visible text contains forbidden word '{word}'" in result.stderr


def test_task_lint_rejects_project_names_in_agent_visible_paths(harbor_task):
    (harbor_task / "environment/ethevals-notes.txt").write_text("plain text\n")
    result = in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task)
    assert result.returncode == 2
    assert "agent-visible path contains forbidden word 'ethevals'" in result.stderr


def test_task_lint_allows_the_shared_image_pin_in_dockerfiles(harbor_task):
    from ethevals.images.tag import image_tag

    agent_pin = "ghcr.io/buidlguidl/" + image_tag(image="agent-shared")
    chain_pin = "ghcr.io/buidlguidl/" + image_tag(image="chain")
    verifier_pin = "ghcr.io/buidlguidl/" + image_tag(image="verifier")
    (harbor_task / "environment/Dockerfile").write_text(f"FROM --platform=linux/amd64 {agent_pin}\nUSER dev\n")
    (harbor_task / "environment/Chain.Dockerfile").write_text(f"FROM {chain_pin} AS chain\nCOPY setup/ /setup/\n")
    (harbor_task / "tests/Dockerfile").write_text(f"FROM {verifier_pin}\nCOPY . /tests\n")
    assert in_process("-m", "ethevals.cli", "lint", "--tasks", harbor_task).returncode == 0


def test_shared_image_files_and_opencode_plugin_contain_no_project_names(tmp_path):
    from harbor.agents.factory import AgentFactory
    from harbor.models.trial.config import AgentConfig
    from ethevals.harbor_tasks import PROJECT_WORDS, SHARED_IMAGE_LINE
    from ethevals.images.tag import BUILD_INPUTS
    from ethevals.opencode import PLUGIN

    images = Path(__file__).resolve().parents[1] / "ethevals/images"
    checked = set()
    for names in BUILD_INPUTS.values():
        for name in names:
            if name in checked:
                continue
            checked.add(name)
            assert not PROJECT_WORDS.search(name), name
            text = (images / name).read_text()
            if name == "Dockerfile" or name.endswith(".Dockerfile"):
                text = SHARED_IMAGE_LINE.sub("", text)
            assert not PROJECT_WORDS.search(text), f"{name}: leaked project name"
    assert not PROJECT_WORDS.search(PLUGIN)
    harbor = AgentConfig(name=None, import_path="ethevals.opencode:OpenCode",
                         model_name="openrouter/deepseek/deepseek-v4.1-flash-1017", kwargs={"version": "1.18.33"},
                         env={"OPENROUTER_API_KEY": "offline-key"})
    built = AgentFactory.create_agent_from_config(harbor, logs_dir=tmp_path)
    assert not PROJECT_WORDS.search(built._build_register_config_command() or "")


def test_free_check_validates_and_skips_a_task_without_compose_host_variable(tmp_path, monkeypatch, capsys):
    from ethevals.cli import main
    from harbor.job import Job

    harbor_task = task_folder(tmp_path, pillar="act")
    def refuse_job(*args, **kwargs):
        raise AssertionError("A skipped task cannot start a job.")

    monkeypatch.setattr(Job, "create", refuse_job)
    monkeypatch.delenv("ARCHIVE_RPC_URL", raising=False)
    settings = harbor_task / "task.toml"
    settings.write_text(settings.read_text() + 'observed = "gate"\n')
    (harbor_task / "tests/observe.py").write_text('import rewardkit as rk\nrk.file_exists("answer.txt", name="observed")\n')
    (harbor_task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    environment:\n      URL: ${ARCHIVE_RPC_URL:?Set ARCHIVE_RPC_URL}\n")
    output = tmp_path / "job"
    assert main(["free-check", "--tasks", str(harbor_task), "--output", str(output)]) == 0
    assert capsys.readouterr().out == (
        f"{harbor_task}: lint passed\n"
        f"{harbor_task}: skipped oracle and nop runs because ARCHIVE_RPC_URL is unset.\n")
    assert not output.exists()
    (harbor_task / "instruction.md").write_text("This is an eval.\n")
    with pytest.raises(SystemExit) as error:
        main(["free-check", "--tasks", str(harbor_task), "--output", str(output)])
    assert error.value.code == 2
    assert "forbidden word 'eval'" in capsys.readouterr().err


def test_manual_workflow_requires_secrets_and_selects_declared_tasks(harbor_task, tmp_path, monkeypatch):
    from ethevals import cli as task_cli

    root = Path(__file__).resolve().parents[2]
    workflow = yaml.safe_load((root / ".github/workflows/fork-check.yml").read_text())
    step = next(step for step in workflow["jobs"]["check"]["steps"]
                if step.get("name") == "Run the fork oracle and nop runs")
    script = step["run"].split("\n", 1)[1].rsplit("\nPY", 1)[0]
    (harbor_task / "environment/docker-compose.yaml").write_text(
        "services:\n  browser:\n    environment:\n      URL: ${ARCHIVE_RPC_URL:?Set ARCHIVE_RPC_URL}\n")
    task = tmp_path / "tasks/question"
    task.parent.mkdir()
    harbor_task.rename(task)
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("ARCHIVE_RPC_URL", raising=False)
    with pytest.raises(SystemExit, match="Missing ARCHIVE_RPC_URL"):
        exec(script, {})
    calls = []
    monkeypatch.setattr(task_cli, "main", lambda args: calls.append(args) or 17)
    monkeypatch.setenv("ARCHIVE_RPC_URL", "https://archive.example/private-probe")
    with pytest.raises(SystemExit) as error:
        exec(script, {})
    assert error.value.code == 17
    assert calls == [["free-check", "--tasks", str(task), "--output", "results/fork-check"]]


@pytest.mark.docker
def test_free_check_rejects_verifier_that_always_passes(harbor_task, tmp_path):
    from ethevals.images.tag import image_tag
    (harbor_task / "environment/Dockerfile").write_text("FROM ghcr.io/buidlguidl/" + image_tag(image="agent") + "\n")
    (harbor_task / "tests/Dockerfile").write_text("FROM ghcr.io/buidlguidl/" + image_tag(image="verifier") + "\nCOPY . /tests\n")
    settings = harbor_task / "task.toml"
    settings.write_text(settings.read_text() + '[verifier]\nenvironment_mode = "separate"\n')
    (harbor_task / "tests/answer.py").write_text(
        'from rewardkit import criterion\n@criterion\ndef unit(workspace):\n'
        '    return {"score": True, "reasoning": "Always passes."}\n')
    (harbor_task / "tests/test.sh").write_text(
        '#!/bin/sh\nset -eu\nrewardkit /tests\n'
    )
    output = tmp_path / "job"
    result = cli("-m", "ethevals.cli", "free-check", "--tasks", harbor_task, "--output", output)
    assert result.returncode == 2, result.stdout + result.stderr
    assert "nop run must give reward 0 with matching checks" in result.stderr
    assert json.loads(next((output / "nop").glob("*/verifier/reward.json")).read_text()) == {"reward": 1.0}


PROMPT_ERROR = "judge prompts cannot ask for JSON inside RewardKit's reasoning string"
PARSE_ERROR = "do not parse JSON from RewardKit reasoning or judge_output"


@pytest.mark.parametrize("file,text,expected", [
    ("tests/prompt.md", "Each reasoning must be a JSON-encoded object.", PROMPT_ERROR),
    ("tests/prompt.md", "JSON-encode an object in reasoning.", PROMPT_ERROR),
    ("tests/prompt.md", "Put a JSON string in reasoning.", PROMPT_ERROR),
    ("tests/prompt.md", "Format reasoning as JSON.", PROMPT_ERROR),
    ("tests/prompt.md", "Put a JSON object in `reasoning`.", PROMPT_ERROR),
    ("tests/judge.toml", "Did the reply explain the unit? Put a JSON object in reasoning.", PROMPT_ERROR),
    ("tests/prompt.md", "Do not put a JSON object in reasoning.", None),
    ("tests/prompt.md", "Return a JSON object containing score and plain-text reasoning.", None),
    ("tests/prompt.md", "Return score and reasoning in JSON.", None),
    ("tests/check.py", "import json\ndef parse(entry):\n    return json.loads(entry['reasoning'])\n", PARSE_ERROR),
    ("tests/check.py", "import json as j\ndef parse(detail):\n    return j.loads(s=detail['judge_output'])\n", PARSE_ERROR),
    ("tests/check.py", "from json import JSONDecoder\ndef parse(reasoning):\n    return JSONDecoder().decode(reasoning)\n",
     PARSE_ERROR),
    ("tests/check.py", "def parse(detail):\n    return detail['judge_output']\n", None),
    ("tests/check.py", "import tomllib\ndef parse(reasoning):\n    return tomllib.loads(reasoning)\n", None),
])
def test_task_lint_rejects_json_in_judge_reasoning(tmp_path, file, text, expected):
    """Behavior: ethevals lint rejects a judge prompt or criterion that asks for JSON inside RewardKit's plain-string
    reasoning, and verifier code that parses JSON from it, but not a prompt that forbids it, JSON for the outer reply,
    a plain read of judge_output, or another format's loads (ADR 0053).
    Bug: a task reintroducing double-encoded judge replies, or lint blocking a task that never parses them."""
    from ethevals.harbor_tasks import lint_task
    from support import agent_task

    task, config = agent_task(tmp_path)
    judge = task / "tests/judge.toml"
    judge.write_text(judge.read_text().replace('guard = "flag"', 'guard = "flag"\nprompt_template = "prompt.md"'))
    (task / "tests/prompt.md").write_text("Evaluate the work.\n\n{criteria}\n")
    assert lint_task(task, config).name == "buidlguidl/question"
    if file == "tests/judge.toml":
        judge.write_text(judge.read_text().replace('description = "', f'description = "{text} ', 1))
    elif file == "tests/prompt.md":
        (task / file).write_text(f"Evaluate the work.\n\n{{criteria}}\n{text}\n")
    else:
        (task / file).write_text(text)
    if expected is None:
        assert lint_task(task, config).name == "buidlguidl/question"
    else:
        with pytest.raises(ValueError, match=expected):
            lint_task(task, config)
