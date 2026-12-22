"""Find tool calls that went looking for this project's own repository or site."""
import json
from pathlib import Path
import re

# The most specific name comes first, so a repository path is recorded as itself and not as the bare name.
NAMES = ("austintgriffith/ethevals", "buidlguidl/ethevals", "ethevals.com", "ethevals")
PATTERN = re.compile("|".join(re.escape(name) for name in NAMES), re.IGNORECASE)


def repo_lookups(trajectory: Path) -> list[str]:
    """The project names that the agent's tool calls used, in order of first use, from Harbor's ATIF trajectory.

    Only tool-call arguments count: the agent's messages, its reasoning, and tool outputs are left out,
    so a file that merely shows the name is no lookup. Embedded subagent trajectories count too.
    A missing or damaged trajectory returns an empty list so trial recovery never drops a verdict.
    """
    if not trajectory.is_file():
        return []
    try:
        data = json.loads(trajectory.read_text())
    except (OSError, ValueError):
        return []
    found = []

    def read(document):
        if not isinstance(document, dict):
            return
        for step in document.get("steps") if isinstance(document.get("steps"), list) else []:
            calls = step.get("tool_calls") if isinstance(step, dict) else None
            for call in calls if isinstance(calls, list) else []:
                if not isinstance(call, dict):
                    continue
                for match in PATTERN.finditer(json.dumps(call.get("arguments"))):
                    if (name := match.group().lower()) not in found:
                        found.append(name)
        for child in document.get("subagent_trajectories") if isinstance(document.get("subagent_trajectories"), list) else []:
            read(child)

    read(data)
    return found
