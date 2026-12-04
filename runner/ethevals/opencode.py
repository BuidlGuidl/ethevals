"""OpenCode that keeps its model keys out of the agent's shell commands."""
import json
import shlex

from harbor.agents.installed.opencode import OpenCode as HarborOpenCode
from harbor.utils.env import is_sensitive_env_key

PLUGIN = "ethevals-hide-keys.js"


class OpenCode(HarborOpenCode):
    """OpenCode's bash tool passes its own environment to every command, keys included.

    Agents that print their environment leaked OPENROUTER_API_KEY into trial files.
    A `shell.env` plugin blanks each credential for shell commands; OpenCode still reads them for its API calls.
    """

    def __init__(self, *args, opencode_config=None, **kwargs):
        config = {**(opencode_config or {})}
        config["plugin"] = [*config.get("plugin", []), f"./{PLUGIN}"]
        super().__init__(*args, opencode_config=config, **kwargs)

    async def install(self, environment) -> None:
        """Install OpenCode, then the plugin package OpenCode would otherwise install when it starts.

        With a plugin configured, OpenCode's start installs `@opencode-ai/plugin` into its config folder,
        which can take minutes and about a gigabyte of memory inside the trial's time limit (ADR 0040).
        OpenCode skips that install when the folder has `node_modules` and a lockfile listing the package,
        which is what plain npm leaves here.
        """
        await super().install(environment)
        await self.exec_as_agent(environment, command=(
            "set -euo pipefail; "
            "if [ -f ~/.nvm/nvm.sh ]; then . ~/.nvm/nvm.sh; fi; "
            "version=$(opencode --version); "
            "mkdir -p ~/.config/opencode && cd ~/.config/opencode && "
            'npm install --save-exact --ignore-scripts --no-audit --no-fund "@opencode-ai/plugin@$version"'))

    def _hidden_names(self) -> list[str]:
        names = {*self.model_connection.env, *self.extra_env}
        return sorted(name for name in names if is_sensitive_env_key(name))

    def _build_register_config_command(self) -> str | None:
        hidden = json.dumps(self._hidden_names())
        plugin = ("export const HideKeys = async () => ({\n"
                  "  \"shell.env\": async (_input, output) => {\n"
                  f"    for (const name of {hidden}) output.env[name] = \"\";\n"
                  "  },\n"
                  "});\n")
        # The plugin path in opencode.json is relative to that file.
        write = f"mkdir -p ~/.config/opencode && printf %s {shlex.quote(plugin)} > ~/.config/opencode/{PLUGIN}"
        config = super()._build_register_config_command()
        return f"{config} && {write}" if config else write
