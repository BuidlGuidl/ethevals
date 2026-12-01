"""Find models that answered for the agent in place of the requested model."""
import json
from pathlib import Path
import re

SNAPSHOT = re.compile(r"-(?:\d{8}|\d{4}-\d{2}-\d{2})$")


def aliases(model: str) -> set[str]:
    """`openrouter/google/gemini-4-neon` also goes by `google/gemini-4-neon` and `gemini-4-neon`."""
    base = SNAPSHOT.sub("", model)
    return {base, base.split("/", 1)[-1], base.rsplit("/", 1)[-1]}


def same_model(a: str, b: str) -> bool:
    return bool(aliases(a) & aliases(b))


def rerouted_models(trajectory: Path, requested: str) -> list[str]:
    """Models other than `requested` that served the main agent's steps in Harbor's ATIF trajectory, in order.

    Subagent steps are left out: an agent may pick a different model for its helpers on purpose.
    A missing or damaged trajectory returns an empty list so trial recovery never drops a verdict.
    """
    if not trajectory.is_file():
        return []
    try:
        data = json.loads(trajectory.read_text())
    except (OSError, ValueError):
        return []
    steps = data.get("steps") if isinstance(data, dict) else None
    if not isinstance(steps, list):
        return []
    rerouted = []
    for step in steps:
        if not isinstance(step, dict):
            continue
        model = step.get("model_name")
        extra = step.get("extra")
        if (step.get("source") != "agent" or (isinstance(extra, dict) and extra.get("is_sidechain"))
                or step.get("llm_call_count") == 0 or not isinstance(model, str) or not model.strip()):
            continue
        model = model.strip()
        # Agents write placeholders such as `<synthetic>` for messages no model produced.
        if model.startswith("<") and model.endswith(">"):
            continue
        if not same_model(model, requested) and not any(same_model(model, seen) for seen in rerouted):
            rerouted.append(model)
    return rerouted
