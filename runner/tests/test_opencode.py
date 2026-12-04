import shlex
from pathlib import Path

import pytest

from harbor.agents.factory import AgentFactory
from harbor.models.trial.config import AgentConfig

from ethevals.job_config import load_job
from ethevals.opencode import PLUGIN


def agents(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "offline-openrouter-key")
    monkeypatch.setenv("EXA_API_KEY", "offline-exa-key")
    config = load_job()
    for key, agent in config.agents.items():
        if agent.name != "opencode":
            continue
        harbor = AgentConfig(name=None, import_path=agent.import_path, model_name=config.models[agent.model].name,
                             kwargs={"version": agent.version}, env=agent.env)
        yield key, agent, AgentFactory.create_agent_from_config(harbor, logs_dir=tmp_path / key)


def test_every_opencode_agent_hides_its_keys_from_shell_commands(tmp_path, monkeypatch):
    found = list(agents(tmp_path, monkeypatch))
    assert found
    for key, agent, built in found:
        # Results still record the agent as OpenCode at the configured version.
        assert (built.name(), built.version()) == ("opencode", agent.version), key
        command = built._build_register_config_command()
        assert f'"./{PLUGIN}"' in command, key
        plugin = shlex.split(command.split("printf %s ", 1)[1].split(" > ", 1)[0])[0]
        assert '"shell.env"' in plugin
        assert '"OPENROUTER_API_KEY"' in plugin and '"EXA_API_KEY"' in plugin
        # The plugin names variables; it never carries their values.
        assert "offline-" not in command


def test_jobs_pass_only_the_import_path_so_harbor_loads_the_subclass():
    config = load_job()
    agent = config.agents["opencode-glm-5.3"]
    harbor = AgentConfig(name=None if agent.import_path else agent.name, import_path=agent.import_path)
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


@pytest.mark.docker
def test_opencode_starts_without_installing_its_plugin_package(tmp_path, monkeypatch):
    # With a plugin configured, OpenCode's start installs @opencode-ai/plugin unless it is already in place.
    # In CI that install took minutes of each trial's time limit, and the environment's memory cap killed
    # OpenCode in about one trial in ten (ADR 0040). Installing the harness now puts the package in place.
    import asyncio
    from harbor.environments.factory import EnvironmentFactory
    from harbor.models.task.task import Task
    from harbor.models.trial.config import EnvironmentConfig
    from harbor.models.trial.paths import TrialPaths

    task = Task(Path(__file__).parent / "fixtures/harbor/concepts/question")
    paths = TrialPaths(tmp_path / "trial")
    paths.mkdir()
    environment = EnvironmentFactory.create_environment_from_config(
        config=EnvironmentConfig(type="docker"), environment_dir=task.paths.environment_dir,
        environment_name=task.short_name, session_id=f"opencode-start-{tmp_path.name}".lower(),
        trial_paths=paths, task_env_config=task.config.environment)
    _, _, agent = next(item for item in agents(tmp_path, monkeypatch) if item[0] == "opencode-glm-5.3")

    async def start():
        await environment.start(force_build=False)
        try:
            with environment.with_default_user(task.config.agent.user), environment.scoped_exec_env(agent.extra_env):
                await agent.setup(environment)
                await agent.exec_as_agent(environment, agent._build_register_config_command())
                await environment.exec(f"nohup python3 -c {shlex.quote(RECORDER)} > /dev/null 2>&1 &")
                await environment.exec(f"sleep 1; python3 -c {shlex.quote(PROBE)}")
                started = await environment.exec(
                    "[ -f ~/.nvm/nvm.sh ] && . ~/.nvm/nvm.sh; opencode debug config",
                    env={"npm_config_registry": "http://127.0.0.1:18081/"}, timeout_sec=300)
                requests = await environment.exec("cat /tmp/registry.log")
                return started, requests
        finally:
            await environment.stop(delete=True)

    started, requests = asyncio.run(start())
    assert started.return_code == 0, started.stdout
    assert PLUGIN in started.stdout
    assert (requests.return_code, requests.stdout) == (0, "/probe\n")
