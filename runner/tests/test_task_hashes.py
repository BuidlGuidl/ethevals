import json
from pathlib import Path
import subprocess

import pytest

from ethevals.job_config import load_job
from ethevals.jobs import plan, task_entry
from ethevals.stamp_rows import stamp_file, stamp_rows
from ethevals.trial_rows import previous_rows, write_rows
from support import job_config, task_folder


def test_display_metadata_and_check_tags_leave_all_three_hashes_unchanged(tmp_path):
    from ethevals.task_hashes import task_hashes

    task = task_folder(tmp_path, pillar="build")
    settings = task / "task.toml"
    original = settings.read_text()
    judge = {"program": "claude-code", "model": "test/model", "effort": "high"}
    before = task_hashes(task, judge)
    settings.write_text(original.replace("[metadata]", '[metadata]\narea = "Tokens"\nlayer = "contracts"'))
    assert task_hashes(task, judge) == before
    settings.write_text(original.replace('modes = ["agent"]', 'modes = ["agent", "skills"]'))
    assert task_hashes(task, judge) == before
    for tag in ("gate", "judgment"):
        settings.write_text(original + f'check = "{tag}"\n')
        assert task_hashes(task, judge) == before
    settings.write_text(original + '\n[metadata.scoring]\ncheck = "gate"\n')
    changed = task_hashes(task, judge)
    assert changed["environment_hash"] != before["environment_hash"]
    assert (changed["instruction_hash"], changed["checks_hash"]) == (before["instruction_hash"], before["checks_hash"])


def test_regrouping_a_task_keeps_the_legacy_trial(tmp_path):
    # An older row names the task by its pillar folder; a new pillar, topic, and stack keep the trial.
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path, pillar="build")
    row, = plan([task], config, [], n_attempts=1)["missing"]
    row.update(schema_version=8, task_id="build/question", status="passed")
    path = tmp_path / "rows.jsonl"
    write_rows(path, [row])
    settings = task / "task.toml"
    settings.write_text(settings.read_text().replace('pillar = "build"\ntopic = "tokens"',
                                                     'pillar = "security"\ntopic = "bridges"\nstack = ["contracts"]'))
    saved = previous_rows(tmp_path, path)
    report = plan([task], config, saved, n_attempts=1)
    write_rows(path, saved)
    assert json.loads(path.read_text()) == row
    assert [identity[0] for identity in report["selected"]] == ["question"]
    assert report["missing"] == report["regrades"] == []


def test_judge_tools_in_checks_leave_agent_hashes_and_shared_pins_unchanged(tmp_path):
    from ethevals.images.tag import BUILD_INPUTS, image_tag
    from ethevals.task_hashes import task_hashes

    task = task_folder(tmp_path)
    before = task_hashes(task)
    pins = {name: image_tag(image=name) for name in BUILD_INPUTS}
    for name in ('install_judge.py', 'agent_judge.py', 'judge-settings.json', 'mcp/package-lock.json'):
        file = task / 'tests' / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text('A pinned judge tool.\n')
    after = task_hashes(task)
    assert {key: after[key] for key in ('instruction_hash', 'environment_hash')} == {
        key: before[key] for key in ('instruction_hash', 'environment_hash')}
    assert after['checks_hash'] != before['checks_hash']
    assert {name: image_tag(image=name) for name in BUILD_INPUTS} == pins
    image_files = {name for files in BUILD_INPUTS.values() for name in files}
    assert not image_files & {'install_judge.py', 'agent_judge.py', 'judge-settings.json'}


@pytest.mark.parametrize("filename", ["README.md", "solution/solve.sh", "task.toml"])
def test_changes_outside_the_agent_and_checks_keep_finished_trials(tmp_path, filename):
    config, task = load_job(job_config(tmp_path, "free")), task_folder(tmp_path)
    row, = plan([task], config, [], n_attempts=1)["missing"]
    row.update(status="passed")
    file = task / filename
    file.write_text(file.read_text().replace("Check a reply.", "Check a unit.") if filename == "task.toml" else "Changed.\n")
    report = plan([task], config, [row], n_attempts=1)
    assert (report["missing_trials"], len(report["selected"]), report["worst_case_usd"]) == (0, 1, 0)
    assert task_entry(task)["hash"] != row["task_hash"]
    assert task_entry(task)["checks_hash"] == row["checks_hash"]


@pytest.mark.parametrize("filename", ["instruction.md", "environment/Dockerfile", "unknown-input.txt"])
def test_agent_changes_rerun_every_mode(tmp_path, filename):
    config = load_job(job_config(tmp_path, "free"))
    task = task_folder(tmp_path, pillar="knowledge", modes=["model-only", "agent", "skills"])
    config.modes = ["model-only", "agent", "skills"]
    config.agents["local"].modes = ["agent", "skills"]
    config.agents["bare"] = config.agents["local"].model_copy(update={"modes": ["model-only"]})
    previous = [{**row, "status": "passed"} for row in plan([task], config, [], n_attempts=1)["missing"]]
    file = task / filename
    file.write_text((file.read_text() if file.exists() else "") + "Changed.\n")
    assert [(row["mode"], row["trial"], row["retry"]) for row in plan([task], config, previous, n_attempts=1)["missing"]] == [
        ("agent", 1, 0), ("skills", 1, 0), ("model-only", 1, 0)]


# Tasks sit flat at tasks/<slug>; older commits kept them under a pillar folder.
@pytest.mark.parametrize("folder", ["tasks/question", "tasks/build/question"])
def test_switch_over_uses_the_historical_folder_and_can_repeat_after_check_edits(tmp_path, folder):
    task = task_folder(tmp_path)
    entry = task_entry(task)
    saved = tmp_path / folder
    if saved != task:
        saved.parent.mkdir()
        task.rename(saved)
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "add", "tasks"], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "-c", "user.name=Test", "-c", "user.email=test@example.org",
                    "commit", "-qm", "Save the task"], check=True)
    if saved != task:
        saved.rename(task)
    row = {"schema_version": 8, "task_id": entry["id"], "task_hash": entry["hash"], "status": "failed", "judge": None}
    (task / "tests/test.sh").write_text("Changed checks.\n")
    stamped, = stamp_rows([row], tmp_path)
    assert {key: stamped[key] for key in ("instruction_hash", "environment_hash", "checks_hash")} == {
        key: entry[key] for key in ("instruction_hash", "environment_hash", "checks_hash")}
    assert (stamped["schema_version"], stamped["status"], stamped["task_hash"]) == (8, "failed", row["task_hash"])
    legacy = {**row, "task_id": "build/question"}
    assert stamp_rows([legacy], tmp_path) == [{**stamped, "task_id": "build/question"}]
    assert stamp_rows([stamped, row], tmp_path) == [stamped, stamped]
    path = tmp_path / "rows.jsonl"
    original = json.dumps({**row, "task_hash": "sha256:missing"}) + "\n"
    path.write_text(original)
    with pytest.raises(ValueError, match="no rows changed"):
        stamp_file(path, tmp_path)
    assert path.read_text() == original
