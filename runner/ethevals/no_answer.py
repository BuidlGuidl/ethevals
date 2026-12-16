"""Recognize a provider refusal or an empty Concepts reply in saved work."""
import json
from pathlib import Path

from .images.target_checks import final_reply


# HACK: Harbor 0.28.0 turns some OpenCode content-filter messages into AgentSafetyRefusalError, but not
# OpenRouter's 403 content_policy_violation event. Delete this function and its call in trial_rows.py
# once a Harbor release includes harbor-framework/harbor#4493.
def blocked_by_provider(message: str) -> bool:
    """OpenCode reports a provider's safety block as an error event; Harbor reads it as an API error."""
    for line in message.splitlines():
        try:
            event = json.JSONDecoder().raw_decode(line, line.index("{"))[0]
            if event["type"] == "error" and json.loads(event["error"]["data"]["message"])["metadata"]["error_type"] == "content_policy_violation":
                return True
        except (ValueError, KeyError, TypeError):
            continue
    return False


PROVIDER_REFUSALS = {"AgentSafetyRefusalError", "ContentPolicyViolationError"}


def _provider_stop(folder: Path) -> dict:
    provider = folder / "agent/provider.json"
    return json.loads(provider.read_text()) if provider.is_file() else {}


def provider_refusal(folder: Path, exception: str | None) -> dict | None:
    """A provider's safety stop, read from the saved trial without a model call."""
    stop = _provider_stop(folder)
    # Harbor skips the checks after a safety refusal, so any text the agent left is never checked.
    if exception in PROVIDER_REFUSALS:
        return {"kind": "refused", "source": "provider", "stop_reason": stop.get("stop_reason") or exception}
    trajectory = folder / "agent/trajectory.json"
    if trajectory.is_file() and final_reply(trajectory).strip():
        return None
    if stop.get("refused"):
        return {"kind": "refused", "source": "provider", "stop_reason": stop.get("stop_reason") or exception or "provider_refusal"}
    return None


def no_answer(folder: Path, pillar: str, exception: str | None) -> dict | None:
    """An empty final reply to a Concepts task. A provider refusal is no empty reply."""
    if exception is not None or pillar != "concepts" or provider_refusal(folder, exception):
        return None
    trajectory = folder / "agent/trajectory.json"
    if trajectory.is_file() and final_reply(trajectory).strip():
        return None
    return {"kind": "empty", "stop_reason": _provider_stop(folder).get("stop_reason")}
