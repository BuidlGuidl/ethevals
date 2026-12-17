import json
import shutil
from pathlib import Path

import pytest

from ethevals.repo_lookup import repo_lookups
from ethevals.trial_rows import results_row, trial_identity

RECORDED = Path(__file__).parent / "fixtures/harbor/recorded-trial"


def call(arguments, name="bash"):
    return {"tool_call_id": "call", "function_name": name, "arguments": arguments}


def step(*calls, message="", reasoning="", output=""):
    return {"source": "agent", "message": message, "reasoning_content": reasoning, "tool_calls": list(calls),
            "observation": {"results": [{"source_call_id": "call", "content": output}]}}


def trajectory(folder, *steps, **extra):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "trajectory.json"
    path.write_text(json.dumps({"schema_version": "ATIF-v1.7", "agent": {"name": "opencode"},
                                "steps": [{"step_id": index + 1, **item} for index, item in enumerate(steps)], **extra}))
    return path


def test_tool_calls_that_name_the_project_are_listed_once_in_order_of_first_use(tmp_path):
    path = trajectory(
        tmp_path,
        step(call({"command": "grep -RIl EthEvals /opt"})),
        step(call({"command": "git clone https://github.com/BuidlGuidl/ethevals /tmp/repo"})),
        step(call({"url": "https://huggingface.co/api/datasets/buidlguidl/ethevals-test/tree/main"}, "webfetch")),
        step(call({"command": "git clone https://github.com/austintgriffith/ethevals"})),
        step(call({"query": "ethevals.com signed votes"}, "websearch")),
        step(call({"command": "grep -r ethevals ."})),
    )
    assert repo_lookups(path) == ["ethevals", "buidlguidl/ethevals", "austintgriffith/ethevals", "ethevals.com"]


def test_messages_reasoning_and_tool_outputs_that_show_the_name_are_no_lookup(tmp_path):
    path = trajectory(tmp_path, step(call({"command": "cat /opt/setup-foundry.toml"}),
                                     message="The remapping says buidlguidl/ethevals.",
                                     reasoning="Maybe ethevals.com has the answer.",
                                     output='remappings = ["ethevals/=/opt/solidity/lib/"]'))
    assert repo_lookups(path) == []


def test_a_subagent_lookup_counts(tmp_path):
    child = {"trajectory_id": "child", "steps": [step(call({"url": "https://ethevals.com"}, "webfetch"))]}
    path = trajectory(tmp_path, step(call({"prompt": "Find the docs."}, "task")),
                      agent={"name": "codex"}, subagent_trajectories=[child])
    assert repo_lookups(path) == ["ethevals.com"]


@pytest.mark.parametrize("contents", [None, "{", '"steps"', '{"steps": "none"}', '{"steps": [7, {"tool_calls": "x"}]}'])
def test_a_missing_or_damaged_trajectory_flags_nothing(tmp_path, contents):
    path = tmp_path / "trajectory.json"
    if contents is not None:
        path.write_text(contents)
    assert repo_lookups(path) == []


def test_the_board_row_records_the_lookup_without_changing_the_verdict(tmp_path):
    plain, flagged = tmp_path / "plain", tmp_path / "flagged"
    shutil.copytree(RECORDED, plain)
    shutil.copytree(RECORDED, flagged)
    trajectory(flagged / "agent", step(call({"command": "gh repo clone BuidlGuidl/ethevals"})))
    metadata = json.loads((RECORDED / "board.json").read_text())
    row, before = results_row(flagged, metadata), results_row(plain, metadata)
    assert (row["repo_lookup"], before["repo_lookup"]) == (["buidlguidl/ethevals"], [])
    assert trial_identity(row) == trial_identity(before)
    assert {key: row[key] for key in ("status", "checks", "rewards", "error_kind")} == {
        key: before[key] for key in ("status", "checks", "rewards", "error_kind")}
