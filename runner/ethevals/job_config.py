"""Load job settings and check their declared credentials before Harbor starts."""
import base64
from datetime import datetime, timezone
from importlib.metadata import version
import json
import os
from pathlib import Path
from time import time
from typing import Any, Literal

from harbor.utils.env import get_required_host_vars, resolve_env_vars
from harbor.models.job.config import RetryConfig
from pydantic import Field, field_validator, model_validator

from .config import Declaration, parse_file


class JudgeSettings(Declaration):
    program: str = "claude-code"
    model: str = "anthropic/claude-opus-5-5"
    effort: Literal["low", "medium", "high"] = "high"
    cost_limit_usd: float = Field(default=2.0, ge=0, allow_inf_nan=False)
    paid_by: Literal["plan", "api_key", "free"] = "plan"
    key_env: str = "CLAUDE_CODE_OAUTH_TOKEN"

    def identity(self) -> dict:
        return {"program": self.program, "model": self.model, "effort": self.effort}

    def environment(self) -> dict[str, str]:
        return {"REWARDKIT_JUDGE": self.program, "REWARDKIT_MODEL": self.model,
                "REWARDKIT_REASONING_EFFORT": self.effort,
                "REWARDKIT_FORCE_SUBSCRIPTION": "1" if self.paid_by == "plan" else "",
                **({"ANTHROPIC_API_KEY": "", "ANTHROPIC_AUTH_TOKEN": ""} if self.paid_by == "plan"
                   else {"CLAUDE_CODE_OAUTH_TOKEN": ""})}


def check_judge_key(settings: JudgeSettings) -> None:
    if settings.paid_by == "free":
        return
    key = os.environ.get(settings.key_env, "")
    if not key.strip():
        raise ValueError(f"The judge requires {settings.key_env}.")
    if settings.paid_by == "api_key" and key.startswith("sk-ant-oat"):
        raise ValueError(f"The judge requires an API key in {settings.key_env}.")


class ModelSettings(Declaration):
    name: str
    effort: str | None = None
    kwargs: dict[str, Any] = Field(default_factory=dict)


class FileCredential(Declaration):
    path: str
    policy: Literal["plan_tokens"]


class AgentSettings(Declaration):
    """One agent: a harness driving a model. A Model only entry names no harness, only the one-call agent's import_path."""
    harness: str | None = None
    # Load a different class while results keep `harness`, e.g. Harbor's OpenCode with an ETH Evals fix.
    import_path: str | None = None
    version: str = Field(min_length=1, pattern=r"^\d+\.\d+\.\d+[^\s]*$")
    model: str
    paid_by: Literal["plan", "api_key", "free"]
    cost_limit_usd: float = Field(ge=0, allow_inf_nan=False)
    modes: list[Literal["model-only", "agent", "skills"]] = Field(default_factory=lambda: ["agent"])
    kwargs: dict[str, Any] = Field(default_factory=dict)
    env: dict[str, str] = Field(default_factory=dict)
    required_env: list[str] = Field(default_factory=list)
    required_files: list[FileCredential] = Field(default_factory=list)

    @model_validator(mode="after")
    def require_harness(self):
        if self.harness is None and set(self.modes) - {"model-only"}:
            raise ValueError("An entry in the agent or skills mode must name its harness")
        if self.harness is None and self.import_path is None:
            raise ValueError("A Model only entry must set import_path")
        if self.harness is None and self.paid_by == "plan":
            raise ValueError("A subscription-paid entry must name its harness")
        return self

    @model_validator(mode="after")
    def require_plan_credential(self):
        if self.paid_by == "plan" and not (self.required_env or self.required_files):
            raise ValueError("A subscription-paid entry must declare a credential requirement")
        return self


class HubSettings(Declaration):
    org: str = Field(min_length=1)
    key_env: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")


# Harbor 0.24.0's default retry.exclude_exceptions. Later Harbor defaults exclude more kinds, such as
# NonZeroAgentExitCodeError, which would stop those new errors from getting their retry.
RETRY_EXCLUSIONS = frozenset({
    "AgentTimeoutError", "VerifierTimeoutError", "RewardFileNotFoundError", "RewardFileEmptyError",
    "VerifierOutputParseError", "ApiUsageLimitError", "AgentSafetyRefusalError", "AgentAuthenticationError",
    "ModelNotFoundError"})


class JobSettings(Declaration):
    harbor_version: str
    n_attempts: int = Field(default=3, gt=0)
    retry: RetryConfig = Field(default_factory=lambda: RetryConfig(max_retries=1), validate_default=True)
    # Harbor's environment.record: new agent trials save the agent's file changes for the viewer.
    record: bool = False
    modes: list[Literal["model-only", "agent", "skills"]]
    models: dict[str, ModelSettings]
    agents: dict[str, AgentSettings]
    judge: JudgeSettings = Field(default_factory=JudgeSettings)
    hub: HubSettings | None = None

    @field_validator("retry")
    @classmethod
    def keep_retry_exclusions(cls, retry: RetryConfig) -> RetryConfig:
        # Harbor's JobConfig asks the same question: was the list set, or did it come from the default?
        if "exclude_exceptions" in retry.model_fields_set:
            return retry
        return retry.model_copy(update={"exclude_exceptions": set(RETRY_EXCLUSIONS)})

    @model_validator(mode="after")
    def check_references(self):
        for key, agent in self.agents.items():
            if agent.model not in self.models:
                raise ValueError(f"agents.{key}.model: unknown model {agent.model!r}")
        for label, entries in (("agents", self.agents), ("models", self.models)):
            for key, entry in entries.items():
                if {"version", "model_name", "reasoning_effort"} & entry.kwargs.keys():
                    raise ValueError(f"{label}.{key}: set version, model, and effort outside kwargs")
                if "max_budget_usd" in entry.kwargs:
                    raise ValueError(f"{label}.{key}: use cost_limit_usd instead of kwargs.max_budget_usd")
        return self

    def credential_names(self) -> set[str]:
        return {self.judge.key_env} | ({self.hub.key_env} if self.hub else set()) | {name for agent in self.agents.values()
                                      for name in [*agent.required_env, *agent.env]}


def load_job(path: Path | None = None) -> JobSettings:
    config = parse_file(JobSettings, path or Path(__file__).with_name("job.yaml"))
    if config.harbor_version != version("harbor"):
        raise ValueError(f"Job requires Harbor {config.harbor_version}; installed version is {version('harbor')}")
    return config


# A trial's refreshed subscription tokens never reach the CI secret, because Harbor deletes the task's copy, and
# trials executing at once would each spend its one refresh token. A trial CI job can last 240 minutes.
TOKEN_MARGIN_SECONDS = 240 * 60


def token_expiry(token: str) -> float | None:
    """When a JWT expires, in seconds since 1970, or None when the token names no expiry."""
    try:
        payload = token.split(".")[1]
        return float(json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["exp"])
    except (IndexError, KeyError, TypeError, ValueError):
        return None


def check_credentials(agent: AgentSettings, key: str) -> None:
    environment = {**os.environ, **resolve_env_vars(agent.env)}
    for variable in agent.required_env:
        if not environment.get(variable, "").strip():
            raise ValueError(f"{key}: missing {variable}")
    for credential in agent.required_files:
        filename = credential.path
        for variable, default in get_required_host_vars({"path": filename}):
            filename = environment.get(variable) or default
            if filename is None:
                raise ValueError(f"{key}: missing {variable}")
        # Match Harbor's default credential directory without changing HOME.
        path = Path.home() / filename[2:] if filename.startswith("~/") else Path(filename)
        if not path.is_file():
            raise ValueError(f"{key}: missing credential file {path}")
        try:
            parsed = json.loads(path.read_text())
        except (ValueError, OSError) as error:
            raise ValueError(f"{key}: {path}: credential must contain subscription tokens") from error
        if credential.policy == "plan_tokens" and (
            not isinstance(parsed, dict) or parsed.get("auth_mode") != "chatgpt"
            or not isinstance(parsed.get("tokens"), dict)
            or not isinstance(parsed["tokens"].get("access_token"), str)
            or not parsed["tokens"]["access_token"].strip()
        ):
            raise ValueError(f"{key}: {path}: credential must contain ChatGPT subscription tokens with auth_mode=chatgpt")
        expiry = token_expiry(parsed["tokens"]["access_token"]) if credential.policy == "plan_tokens" else None
        if expiry is not None and expiry <= time() + TOKEN_MARGIN_SECONDS:
            raise ValueError(f"{key}: {path}: the ChatGPT subscription tokens expire at "
                             f"{datetime.fromtimestamp(expiry, timezone.utc):%Y-%m-%d %H:%M} UTC, before a trial could finish. "
                             "Sign in to Codex again and replace the credential")
