"""Replay RewardKit in a task image, with saved judge results when inputs match."""
import asyncio
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tomllib

sys.path[0:0] = ["/root/verifier", "/opt"]


def _path_ok(path: Path, *, directory: bool = False) -> bool:
    try:
        return path.is_dir() if directory else path.is_file()
    except PermissionError:
        return False


def saved_details(path: Path):
    """The saved reward details, or None when they are missing or unreadable, such as a file a crash cut short."""
    try:
        details = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return details if isinstance(details, dict) and all(isinstance(detail, dict) for detail in details.values()) else None


def leaves(details):
    for detail in details.values():
        if detail.get("kind") == "group":
            yield from leaves({part["name"]: part["detail"] for part in detail["components"]})
        else:
            yield detail


def prompt_source(template):
    """A prompt template rendered at run time, such as prompt-rendered.md, is named by the file it is rendered from."""
    return template.replace("-rendered", "")


def judge_keys(tests, name):
    """The checks inputs that make up one judge: its criteria file, its settings (tests/<name>-settings.json, else
    tests/judge-settings.json), the judge version, and its prompt's source."""
    spec = Path(tests) / f"{name}.toml"
    template = tomllib.loads(spec.read_text()).get("judge", {}).get("prompt_template") if spec.is_file() else None
    settings = f"{name}-settings.json" if (Path(tests) / f"{name}-settings.json").is_file() else "judge-settings.json"
    return ["@judge", *("tests/" + file for file in [f"{name}.toml", settings, *([prompt_source(template)] if template else [])])]


def replay(tests_dir, *, workspace="/app", output="/logs/verifier/reward.json", **kwargs):
    from rewardkit import Reward
    from rewardkit.runner import _discover_layout, _evaluate_layout, _flatten_layout, _write_outputs

    item = json.loads(Path(os.environ["ETHEVALS_REGRADE_ITEM"]).read_text())
    source = Path(os.environ["ETHEVALS_REGRADE_SOURCE"])
    saved_path = source / "saved-verifier/reward-details.json"
    details = saved_details(saved_path)
    saved = list(leaves(details)) if details else []
    layout = _discover_layout(tests_dir, workspace)

    class SavedReward(Reward):
        def __init__(self, original, detail):
            self.name, self.reward_weight = original.name, original.reward_weight
            self.detail = detail

        @property
        def score(self):
            return self.detail["score"]

        def to_detail_dict(self, score):
            return self.detail

    cached = {}
    pending = []
    old_inputs = item["source_row"].get("checks_inputs", {})
    new_inputs = item["checks_inputs"]
    def has_error(detail):
        guard = detail.get("guard")
        return bool(isinstance(guard, dict) and guard.get("error")) or any(
            isinstance(criterion, dict) and criterion.get("error") for criterion in detail.get("criteria") or [])

    for reward in _flatten_layout(layout):
        if reward.judge is None:
            pending.append(reward)
            continue
        changed = any(old_inputs.get(key) != new_inputs.get(key) for key in judge_keys(tests_dir, reward.name))
        judge = reward.judge
        files = [*getattr(judge, "files", []), *([judge.atif_trajectory] if getattr(judge, "atif_trajectory", None) else [])]
        if getattr(judge, "agent", None):
            # A judge whose inputs are prepared on their own has its own manifest, judge-inputs-<name>.json.
            manifest = "judge-inputs.json"
            if (Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier")) / f"judge-inputs-{reward.name}.json").is_file():
                manifest = f"judge-inputs-{reward.name}.json"
            previous_inputs = source / "saved-verifier" / manifest
            current_inputs = Path(os.environ.get("REWARDKIT_LOG_DIR", "/logs/verifier")) / manifest
            if not previous_inputs.is_file() or not current_inputs.is_file() or previous_inputs.read_bytes() != current_inputs.read_bytes():
                changed = True
        for filename in files:
            previous = (source / "agent/trajectory.json" if filename == getattr(judge, "atif_trajectory", None) else
                        source / "saved-verifier" / Path(filename).relative_to("/logs/verifier"))
            if not previous.is_file() or previous.read_bytes() != Path(filename).read_bytes():
                changed = True
        names = {criterion.name for criterion in reward.criteria}
        matching = [detail for detail in saved if detail.get("kind") in {"llm", "agent", "jev"}
                    and {criterion.get("name") for criterion in detail.get("criteria") or []
                         if isinstance(criterion, dict)} == names]
        # Never reuse a saved judge detail that recorded an error or is missing on an errored trial (ADR 0053).
        if not changed and (any(has_error(detail) for detail in matching)
                            or (item["source_row"].get("status") == "error" and len(matching) != 1)):
            changed = True
        if changed:
            if not item["judge_required"]:
                raise ValueError("The judge's input changed without a judge reserve")
            if getattr(judge, "mcp_servers", None):
                raise ValueError(f"The {reward.name} judge changed and needs a live page or chain, which saved output can't give it")
            pending.append(reward)
        else:
            if len(matching) != 1:
                raise ValueError("The saved judge result is unavailable")
            cached[id(reward)] = SavedReward(reward, matching[0])

    async def evaluate():
        for reward in pending:
            await reward.arun()
    asyncio.run(evaluate())

    def replace(node):
        if isinstance(node, Reward):
            return cached.get(id(node), node)
        node.inputs = {name: replace(child) for name, child in node.inputs.items()}
        return node
    layout.dimensions = {name: replace(node) for name, node in layout.dimensions.items()}
    if layout.spec_inputs is not None:
        layout.spec_inputs = {name: replace(node) for name, node in layout.spec_inputs.items()}
    rewards, details = _evaluate_layout(layout)
    destination = Path(output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    _write_outputs(destination, rewards, details)
    return rewards


def check_one():
    sys.path.insert(0, "/tests")
    item = json.loads(Path(os.environ["ETHEVALS_REGRADE_ITEM"]).read_text())
    if item["judge_required"] and Path("/tests/install_judge.py").is_file():
        from install_judge import install
        install()
    import rewardkit.runner
    rewardkit.runner.run = replay
    if Path("/tests/run_reward.py").is_file():
        sys.argv = ["/tests/run_reward.py"]
        runpy.run_path("/tests/run_reward.py", run_name="__main__")
    else:
        if not Path("/judge/submission").is_dir() and Path("/logs/verifier/judge-inputs").is_dir():
            from agent_judge import prepare, environment
            home = prepare(list(Path("/logs/verifier/judge-inputs").iterdir()))
            clean = environment(home)
            os.environ.clear()
            os.environ.update(clean)
        replay("/tests")


def batch():
    items = json.loads(Path("/batch/regrade.json").read_text())
    for index, item in enumerate(items):
        destination = Path("/batch") / str(index)
        if (destination / "regrade-finished.json").is_file():
            continue
        shutil.rmtree("/tests", ignore_errors=True)
        shutil.copytree("/original-tests", "/tests")
        shutil.rmtree("/logs", ignore_errors=True)
        shutil.rmtree("/judge", ignore_errors=True)
        shutil.copytree(destination / "agent", "/logs/agent")
        if (destination / "saved-verifier").is_dir():
            shutil.copytree(destination / "saved-verifier", "/logs/verifier")
        else:
            Path("/logs/verifier").mkdir(parents=True)
        # A judge error note from the saved run would outlive the fresh answers.
        for filename in ("reward.json", "reward-details.json", "judge-error.txt"):
            (Path("/logs/verifier") / filename).unlink(missing_ok=True)
        (destination / "regrade-error.json").unlink(missing_ok=True)
        item_file = destination / "item.json"
        item_file.write_text(json.dumps(item))
        # Shared-mode images keep RewardKit in /root/verifier/.venv so the agent cannot see it in global Python.
        verifier_venv_bin = Path("/root/verifier/.venv/bin")
        verifier_python = str(verifier_venv_bin / "python3") if (
            importlib.util.find_spec("rewardkit") is None and _path_ok(verifier_venv_bin / "python3")
        ) else "python3"
        base_path = os.environ.get("PATH", "")
        if _path_ok(verifier_venv_bin, directory=True) and str(verifier_venv_bin) not in base_path.split(":"):
            base_path = f"{base_path}:{verifier_venv_bin}" if base_path else str(verifier_venv_bin)
        environment = {**os.environ, "PATH": base_path, "ETHEVALS_REGRADE_ITEM": str(item_file),
                       "ETHEVALS_REGRADE_SOURCE": str(destination), "PYTHON_DOTENV_DISABLED": "1"}
        # Judges whose criteria and inputs are unchanged keep their saved answers.
        # Saved output with its own run_reward.py replays in process, since a rewardkit wrapper would call it again.
        in_process = item["kind"] == "evidence" and Path("/tests/run_reward.py").is_file()
        if item["kind"] in {"concepts", "evidence", "recheck"} and not in_process:
            wrapper = Path("/regrade-bin/rewardkit")
            wrapper.parent.mkdir(exist_ok=True)
            wrapper.write_text(f"#!/bin/sh\nexec {verifier_python} /regrade.py check\n")
            wrapper.chmod(0o755)
            environment["PATH"] = str(wrapper.parent) + ":" + base_path
            command = ["sh", "/tests/test.sh"]
        else:
            if not Path("/tests/check_records.py").is_file():
                for candidate in ("/root/verifier/check_records.py", "/opt/check_records.py"):
                    if _path_ok(Path(candidate)):
                        shutil.copyfile(candidate, "/tests/check_records.py")
                        break
            command = [verifier_python, "/regrade.py", "check"]
        completed = subprocess.run(command, env=environment, capture_output=True, text=True)
        Path("/logs/verifier/regrade.log").write_text(completed.stdout + completed.stderr)
        if completed.returncode:
            (destination / "regrade-error.json").write_text(json.dumps({
                "error_kind": "judge" if item["judge_required"] else "verification",
                "error_reason": "The regrade failed; see regrade.log."}))
        shutil.copytree("/logs/verifier", destination / "verifier", dirs_exist_ok=True)
        # The host reads these files as another user; task tests may leave private folders.
        subprocess.run(["chmod", "-R", "a+rX", str(destination)], check=True)
        (destination / "regrade-finished.json").write_text(json.dumps(datetime.now(timezone.utc).isoformat()))


if __name__ == "__main__":
    batch() if sys.argv[1] == "batch" else check_one()
