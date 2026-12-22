import json
from pathlib import Path
import shutil

import pytest

from ethevals.reroutes import rerouted_models
from ethevals.trial_rows import fold_rows, recover_regrades, results_row, trial_identity

RECORDED = Path(__file__).parent / "fixtures/harbor/recorded-trial"


def step(model, source="agent", sidechain=False, calls=1):
    return {"source": source, "model_name": model, "llm_call_count": calls, "extra": {"is_sidechain": sidechain},
            "message": "..."}


def trajectory(tmp_path, *steps):
    path = tmp_path / "trajectory.json"
    path.write_text(json.dumps({"schema_version": "ATIF-v1.7", "agent": {"name": "claude-code"},
                                "steps": [{"step_id": index + 1, **item} for index, item in enumerate(steps)]}))
    return path


def test_main_agent_models_other_than_the_requested_one_are_listed_once_in_order(tmp_path):
    path = trajectory(tmp_path, step(None, "user"), step("claude-fable-5-2"), step("claude-opus-4-8"),
                      step("claude-opus-4-8-20260701"), step("claude-fable-5-2"), step("claude-sonnet-5-5"),
                      step("anthropic/claude-opus-4-8"))
    assert rerouted_models(path, "anthropic/claude-fable-5-2") == ["claude-opus-4-8", "claude-sonnet-5-5"]
    # Reversed order (dated snapshot first, plain alias second) still deduplicates to one entry.
    reversed_path = trajectory(tmp_path, step("claude-opus-4-8-20260701"), step("claude-opus-4-8"))
    assert rerouted_models(reversed_path, "anthropic/claude-fable-5-2") == ["claude-opus-4-8-20260701"]


def test_a_trial_that_stays_on_the_requested_model_is_not_rerouted(tmp_path):
    path = trajectory(tmp_path, step("claude-fable-5-2"), step("claude-fable-5-2"))
    assert rerouted_models(path, "anthropic/claude-fable-5-2") == []


@pytest.mark.parametrize("requested, served", [
    ("anthropic/claude-fable-5-2", "anthropic/claude-fable-5-2"),
    ("anthropic/claude-fable-5-2", "claude-fable-5-2"),
    ("anthropic/claude-fable-5-2", "claude-fable-5-2-20261101"),
    ("anthropic/claude-fable-5-2", "claude-fable-5-2-2026-11-01"),
    ("openrouter/google/gemini-4-neon", "google/gemini-4-neon"),
    ("openrouter/google/gemini-4-neon", "gemini-4-neon"),
    ("openrouter/google/gemini-4-neon", "google/gemini-4-neon-20261101"),
    ("openai/gpt-6.2-sol", "gpt-6.2-sol"),
])
def test_provider_prefixes_and_dated_snapshots_are_the_requested_model(tmp_path, requested, served):
    assert rerouted_models(trajectory(tmp_path, step(served)), requested) == []


@pytest.mark.parametrize("requested, served", [
    ("anthropic/claude-fable-5-2", "claude-fable-5-1"),
    ("anthropic/claude-fable-5-2", "claude-fable-5-2-mini"),
    ("openrouter/google/gemini-4-neon", "google/gemini-4-argon"),
])
def test_a_different_model_with_a_similar_name_is_a_reroute(tmp_path, requested, served):
    path = trajectory(tmp_path, step(served))
    assert rerouted_models(path, requested) == [served]


def test_subagents_placeholders_and_steps_without_a_model_call_are_not_reroutes(tmp_path):
    path = trajectory(tmp_path, step("claude-fable-5-2"),
                      step("claude-sonnet-5-5", sidechain=True),
                      step("<synthetic>"),
                      step("claude-haiku-5-5", calls=0),
                      step("claude-opus-4-8", source="user"),
                      step(""), step(None), step(7))
    assert rerouted_models(path, "anthropic/claude-fable-5-2") == []


def test_a_trial_without_a_trajectory_is_not_rerouted(tmp_path):
    assert rerouted_models(tmp_path / "agent/trajectory.json", "anthropic/claude-fable-5-2") == []


def test_a_damaged_trajectory_keeps_a_confirmed_refusal_row(tmp_path):
    folder, metadata = recorded(tmp_path)
    (folder / "agent/trajectory.json").write_text("{")
    result_path = folder / "result.json"
    result = json.loads(result_path.read_text())
    result["exception_info"] = {
        "exception_type": "AgentSafetyRefusalError", "exception_message": "Refused.",
        "exception_traceback": "", "occurred_at": result["finished_at"],
    }
    # Harbor skips the checks after a safety refusal.
    result["verifier_result"] = None
    result_path.write_text(json.dumps(result))
    shutil.rmtree(folder / "verifier")
    row = results_row(folder, metadata)
    assert (row["status"], row["error_kind"], row["rerouted_to"]) == ("failed", None, [])
    assert row["refusal"] == {"kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"}


def recorded(tmp_path, *steps):
    folder = tmp_path / "trial"
    shutil.copytree(RECORDED, folder)
    if steps:
        trajectory(folder / "agent", *steps)
    return folder, json.loads((folder / "board.json").read_text())


def test_the_board_row_records_the_models_that_took_over(tmp_path):
    folder, metadata = recorded(tmp_path, step("model"), step("other/fallback"))
    plain = results_row(*recorded(tmp_path / "plain"))
    row = results_row(folder, metadata)
    assert row["rerouted_to"] == ["other/fallback"]
    assert plain["rerouted_to"] == []
    assert trial_identity(row) == trial_identity(plain)
    assert {key: row[key] for key in ("status", "checks", "rewards", "error_kind")} == {
        key: plain[key] for key in ("status", "checks", "rewards", "error_kind")}


def test_a_regrade_keeps_the_rerouted_models_and_repo_lookups_of_the_original_trial(tmp_path):
    old = {**results_row(*recorded(tmp_path)), "rerouted_to": ["claude-opus-4-8"], "repo_lookup": ["ethevals"]}
    job = tmp_path / "output/jobs/checked"
    shutil.copytree(RECORDED, job / "0")
    (job / "0/regrade-finished.json").write_text(json.dumps("2026-12-01T12:00:00Z"))
    (job / "regrade.json").write_text(json.dumps([{
        "kind": "evidence", "source_row": old, "checks_hash": old["checks_hash"], "checks_inputs": old["checks_inputs"],
        "checks_generation": 1, "judge": None, "judge_paid_by": None, "judge_required": False, "retry": old["retry"]}]))
    row, = fold_rows([old], recover_regrades(tmp_path / "output"))
    assert (row["regraded_at"], row["rerouted_to"], row["repo_lookup"]) == (
        "2026-12-01T12:00:00Z", ["claude-opus-4-8"], ["ethevals"])
