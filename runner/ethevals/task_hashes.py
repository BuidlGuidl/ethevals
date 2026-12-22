"""Hash instructions, environments, and checks separately."""
import hashlib
import json
from pathlib import Path
import tomllib

from harbor.publisher.packager import DEFAULT_IGNORES
import pathspec


# Allowed metadata keys stay out of every hash by construction. Older commits also used area and layer,
# so retired keys remain unhashed to keep stamping old commits stable.
ALLOWED_METADATA = ("pillar", "topic", "stack", "modes", "checks")
RETIRED_METADATA = ("area", "layer")
UNHASHED_METADATA = ALLOWED_METADATA + RETIRED_METADATA

LEGACY_MODES = {"internet": "agent", "vanilla": "model-only"}
# Rows, plans, and CI artifacts saved before ADR 0056 call the harness `agent`.
LEGACY_KEYS = {"agent": "harness", "agent_version": "harness_version"}


def canonical_mode(mode: str | None) -> str | None:
    """Older rows and CI artifacts use the earlier mode names internet and vanilla."""
    return LEGACY_MODES.get(mode, mode)


def current_names(row: dict) -> dict:
    """A saved row, plan item, or board.json with today's mode names and harness keys (ADR 0054, ADR 0056)."""
    if not LEGACY_KEYS.keys() & row.keys() and canonical_mode(row.get("mode")) == row.get("mode"):
        return row
    renamed = {LEGACY_KEYS[key]: value for key, value in row.items() if key in LEGACY_KEYS}
    renamed.update((key, value) for key, value in row.items() if key not in LEGACY_KEYS)
    if "mode" in renamed:
        renamed["mode"] = canonical_mode(renamed["mode"])
    return renamed


def task_slug(task_id: str) -> str:
    """Older trial IDs include the pillar folder."""
    return task_id.rsplit("/", 1)[-1]


def digest(value) -> str:
    return "sha256:" + hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def task_hashes(path: Path, judge: dict | None = None) -> dict:
    document = tomllib.loads((path / "task.toml").read_text())
    ignored = path / ".gitignore"
    spec = pathspec.PathSpec.from_lines("gitignore", ignored.read_text().splitlines() if ignored.exists() else DEFAULT_IGNORES)
    instruction, environment, checks = {}, {}, {}
    for file in sorted(path.rglob("*")):
        name = file.relative_to(path).as_posix()
        if not file.is_file() or spec.match_file(name) or name == "task.toml":
            continue
        # carry.json only says which saved trials still hold, so it changes no hash.
        if name in {"README.md", "carry.json"} or name.startswith("solution/"):
            continue
        inputs = instruction if name == "instruction.md" else checks if name.startswith("tests/") else environment
        inputs[name] = "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest()
    checks["@verifier"] = document.pop("verifier", {})
    checks["@artifacts"] = document.pop("artifacts", [])
    checks["@judge"] = judge
    document.pop("solution", None)
    info = document.get("task", {})
    for key in ("name", "description", "authors", "keywords", "version"):
        info.pop(key, None)
    if not info:
        document.pop("task", None)
    metadata = document.get("metadata", {})
    for key in UNHASHED_METADATA:
        metadata.pop(key, None)
    if not metadata:
        document.pop("metadata", None)
    environment["@settings"] = document
    return {"instruction_hash": digest(instruction), "environment_hash": digest(environment),
            "checks_hash": digest(checks), "checks_inputs": checks}
