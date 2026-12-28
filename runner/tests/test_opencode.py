import json
import os
import shlex
import subprocess
from pathlib import Path

import pytest

from harbor.agents.factory import AgentFactory

from ethevals.job_config import load_job
from ethevals.jobs import harbor_agent
from ethevals.opencode import PLUGIN
from ethevals.skills import load_skill_bundle


def build(config, agent, logs_dir, **options):
    """Build a Harbor agent from a job.yaml entry the way the runner does."""
    return AgentFactory.create_agent_from_config(harbor_agent(agent, config.models[agent.model]), logs_dir=logs_dir, **options)


def agents(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "offline-openrouter-key")
    monkeypatch.setenv("EXA_API_KEY", "offline-exa-key")
    config = load_job()
    for key, agent in config.agents.items():
        if agent.harness != "opencode":
            continue
        yield key, agent, build(config, agent, tmp_path / key)


def written_model(built, home):
    """The settings Harbor writes to opencode.json for the model id OpenCode calls. Settings under any other key are ignored."""
    home.mkdir()
    subprocess.run(["sh", "-c", built._build_register_config_command()],
                   env={**os.environ, "HOME": str(home)}, check=True, capture_output=True, text=True)
    written = json.loads((home / ".config/opencode/opencode.json").read_text())
    provider, model_id = built.model_name.split("/", 1)
    return written["provider"][provider]["models"].get(model_id, {})


def test_every_opencode_agent_hides_its_keys_from_shell_commands(tmp_path, monkeypatch):
    found = list(agents(tmp_path, monkeypatch))
    assert found
    for key, agent, built in found:
        # Results still record the harness as OpenCode at the configured version.
        assert (built.name(), built.version()) == ("opencode", agent.version), key
        command = built._build_register_config_command()
        assert f'"./{PLUGIN}"' in command, key
        plugin = shlex.split(command.split("printf %s ", 1)[1].split(" > ", 1)[0])[0]
        assert '"shell.env"' in plugin
        assert '"OPENROUTER_API_KEY"' in plugin and '"EXA_API_KEY"' in plugin
        # The plugin names variables; it never carries their values.
        assert "offline-" not in command


def test_every_opencode_agent_can_search_the_web(tmp_path, monkeypatch):
    # OpenCode 1.18.33 hides its websearch tool from OpenRouter models unless OPENCODE_ENABLE_EXA is set,
    # so Agent trials ran with webfetch alone (ADR 0052).
    found = list(agents(tmp_path, monkeypatch))
    assert found
    for key, _, built in found:
        assert built.extra_env.get("OPENCODE_ENABLE_EXA") == "true", key


def test_every_opencode_agent_pins_its_model_limits(tmp_path, monkeypatch):
    # Without a pinned limit OpenCode reads it from models.dev, which listed 4,096 output tokens for DeepSeek 1214
    # for six hours, and steps ended mid-thought (ADR 0059).
    found = list(agents(tmp_path, monkeypatch))
    assert found
    for key, _, built in found:
        limit = written_model(built, tmp_path / f"home-{key}").get("limit", {})
        # OpenCode's default cap of 32,000 already ended GLM's steps mid-thought (ADR 0015).
        assert limit.get("output", 0) > 32_000, key
        # OpenCode keeps up to 131,072 tokens of the context free for output, so a smaller context leaves no room to work.
        assert limit.get("context", 0) > 131_072, key


def test_opencode_and_model_only_send_the_same_openrouter_routing_for_a_model(tmp_path, monkeypatch):
    # OpenCode applies model options only under the model id it calls; under any other key the routing is ignored.
    found = list(agents(tmp_path, monkeypatch))
    config = load_job()
    model_only = {agent.model: build(config, agent, tmp_path / key)
                  for key, agent in config.agents.items() if agent.import_path == "ethevals.model_only:ModelOnlyAgent"}
    expected_routed = {
        "opencode-glm-5.3": {"order": ["cloudflare", "fireworks/spot/flex"]},
        "opencode-kimi-k3.1-pro": {"order": ["fireworks/spot"]},
        "opencode-ergo-1.0": {"order": ["amazon-bedrock/global"]},
        "opencode-gemini-4-neon": {"order": ["google-ai-studio/flex"]},
        "opencode-gemini-helium": {"order": ["google-ai-studio/flex"]},
        "opencode-muse-glimmer-1.5": {"order": ["deepinfra/fp4"]},
    }
    routed = {}
    for key, agent, built in found:
        opencode_route = written_model(built, tmp_path / f"home-{key}").get("options", {}).get("provider")
        assert opencode_route == model_only[agent.model].options.completion.get("extra_body", {}).get("provider"), key
        if opencode_route is not None:
            routed[key] = opencode_route
    assert routed == expected_routed


def test_jobs_pass_only_the_import_path_so_harbor_loads_the_subclass():
    config = load_job()
    agent = config.agents["opencode-glm-5.3"]
    harbor = harbor_agent(agent, config.models[agent.model])
    assert AgentFactory.get_agent_class_from_config(harbor).__module__ == "ethevals.opencode"


# A registry that records every request; a start that goes to the registry shows up in its log.
# The test sends one request of its own first, so an empty log from a recorder that never ran can't pass.
RECORDER = """
import http.server
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        open('/tmp/registry.log', 'a').write(self.path + '\\n')
        self.send_response(404)
        self.end_headers()
http.server.HTTPServer(('127.0.0.1', 18081), Handler).serve_forever()
"""


PROBE = """
import urllib.error, urllib.request
try:
    urllib.request.urlopen('http://127.0.0.1:18081/probe')
except urllib.error.HTTPError:
    pass
"""


@pytest.fixture(scope="module")
def opencode_in_docker(tmp_path_factory):
    """What the board's OpenCode reports in a task's container, with the skill bundle installed. No model is called.

    Installing OpenCode takes most of the time, so the tests below share one container.
    """
    import asyncio
    from harbor.environments.factory import EnvironmentFactory
    from harbor.models.task.task import Task
    from harbor.models.trial.config import EnvironmentConfig
    from harbor.models.trial.paths import TrialPaths

    tmp_path = tmp_path_factory.mktemp("opencode")
    task = Task(Path(__file__).parent / "fixtures/harbor/question")
    paths = TrialPaths(tmp_path / "trial")
    paths.mkdir()
    bundle = tmp_path / "bundle"
    load_skill_bundle().write_to(bundle)
    environment = EnvironmentFactory.create_environment_from_config(
        config=EnvironmentConfig(type="docker"), environment_dir=task.paths.environment_dir,
        environment_name=task.short_name, session_id=f"opencode-start-{tmp_path.parent.name}-{tmp_path.name}".lower(),
        trial_paths=paths, task_env_config=task.config.environment)

    async def start(agent):
        await environment.start(force_build=False)
        try:
            with environment.with_default_user(task.config.agent.user), environment.scoped_exec_env(agent.extra_env):
                await agent.setup(environment)
                await environment.upload_dir(source_dir=bundle, target_dir=agent.skills_dir)
                await agent.exec_as_agent(environment, agent._build_register_skills_command())
                await agent.exec_as_agent(environment, agent._build_register_config_command())
                await environment.exec(f"nohup python3 -c {shlex.quote(RECORDER)} > /dev/null 2>&1 &")
                await environment.exec(f"sleep 1; python3 -c {shlex.quote(PROBE)}")

                def opencode(command, **env):
                    return environment.exec(f"[ -f ~/.nvm/nvm.sh ] && . ~/.nvm/nvm.sh; {command}",
                                            env={"npm_config_registry": "http://127.0.0.1:18081/", **env}, timeout_sec=300)

                return {
                    "config": await opencode("opencode debug config"),
                    # The tools OpenCode offers its build agent when running the configured OpenRouter model.
                    "tools": await opencode("opencode debug agent build",
                                            OPENCODE_CONFIG_CONTENT=json.dumps({"model": agent.model_name})),
                    # OpenCode exits before a pipe takes more than 64 KB, so the list goes through a file.
                    "skills": await opencode("opencode debug skill > /tmp/skills.json && cat /tmp/skills.json"),
                    "requests": await environment.exec("cat /tmp/registry.log"),
                }
        finally:
            await environment.stop(delete=True)

    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("OPENROUTER_API_KEY", "offline-openrouter-key")
        patch.setenv("EXA_API_KEY", "offline-exa-key")
        config = load_job()
        return asyncio.run(start(build(config, config.agents["opencode-glm-5.3"], tmp_path / "agent", skills_dir="/opt/skills")))


@pytest.mark.docker
def test_opencode_starts_without_installing_its_plugin_package(opencode_in_docker):
    # With a plugin configured, OpenCode's start installs @opencode-ai/plugin unless it is already in place.
    # In CI that install took minutes of each trial's time limit, and the environment's memory cap killed
    # OpenCode in about one trial in ten (ADR 0040). Installing the harness now puts the package in place.
    started, tools, requests = (opencode_in_docker[key] for key in ("config", "tools", "requests"))
    assert started.return_code == 0, started.stdout
    loaded = json.loads(started.stdout)
    assert any(item.endswith(f"/{PLUGIN}") for item in loaded.get("plugin", [])), started.stdout
    assert loaded["provider"]["openrouter"]["models"]["z-ai/glm-5.3"]["options"]["provider"] == {
        "order": ["cloudflare", "fireworks/spot/flex"],
    }, started.stdout
    assert tools.return_code == 0, tools.stdout
    assert json.loads(tools.stdout)["tools"].get("websearch") is True, tools.stdout
    assert (requests.return_code, requests.stdout) == (0, "/probe\n")


@pytest.mark.docker
def test_opencode_finds_every_skill_in_its_global_folder(opencode_in_docker):
    # A skills trial changes nothing the agent reads, so a skill OpenCode skips would lower the score unseen.
    # OpenCode takes a skill's name from its SKILL.md, and why/SKILL.md calls itself why-ethereum (ADR 0058).
    skills, tools = opencode_in_docker["skills"], opencode_in_docker["tools"]
    assert skills.return_code == 0, skills.stdout
    found = [skill["name"] for skill in json.loads(skills.stdout) if "/.config/opencode/skills/" in skill["location"]]
    assert sorted(found) == [
        "addresses", "audit", "building-blocks", "concepts", "crops", "frontend-playbook", "frontend-ux", "gas",
        "indexing", "l2s", "noir", "orchestration", "protocol", "qa", "security", "ship", "standards", "testing",
        "tools", "wallets", "why-ethereum"]
    assert json.loads(tools.stdout)["tools"].get("skill") is True, tools.stdout
