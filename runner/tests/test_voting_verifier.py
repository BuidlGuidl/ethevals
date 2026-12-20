"""Unit tests for the voting-page source bundler and check_records helper (runs in CI without Docker or models)."""
import json
import os
from pathlib import Path

import pytest

from support import ROOT, load_helper

VOTING_TESTS = ROOT / "tasks/build/voting-page/tests"
source_bundle = load_helper("voting_source_bundle", VOTING_TESTS / "source_bundle.py")
CONTRACTS = source_bundle.CONTRACTS
EvidenceError = source_bundle.EvidenceError
bundle = source_bundle.bundle


@pytest.fixture(autouse=True)
def trusted_typescript(monkeypatch):
    if not os.environ.get("VOTING_VERIFIER_DEPS"):
        monkeypatch.setenv("VOTING_VERIFIER_DEPS", str(ROOT / "site"))


@pytest.fixture
def inputs(tmp_path):
    app = tmp_path / "app"
    app.mkdir()
    (app / "index.html").write_text('<script type="module" src="/entry.tsx"></script>')
    (app / "entry.tsx").write_text('import { value } from "@local/helper"; export const page = value;')
    (app / "helpers").mkdir()
    (app / "helpers/helper.ts").write_text("export const value = 42; // full helper outside src")
    (app / "package.json").write_text('{"dependencies": {}}')
    (app / "tsconfig.json").write_text('{"compilerOptions":{"baseUrl":".","paths":{"@local/*":["helpers/*"]}}}')
    context = tmp_path / "public.json"
    context.write_text(json.dumps({
        "chainId": 31337,
        "rpcUrl": "http://chain:8545",
        **{key: "0x" + str(i) * 40 for i, key in enumerate(("token", "voteToken", "governor", "timelock"), 1)},
    }))
    contracts = tmp_path / "contracts"
    for name in CONTRACTS + ["abi/Token.json", "abi/VoteToken.json", "abi/TokenGovernor.json"]:
        file = contracts / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("[]" if file.suffix == ".json" else "pragma solidity ^0.8.0;")
    return app, context, contracts, tmp_path / "evidence"


def test_full_imported_helper_and_alias(inputs):
    manifest = bundle(*inputs)
    evidence = (inputs[3] / "source-evidence.txt").read_text()
    assert "1: export const value = 42; // full helper outside src" in evidence
    assert manifest["imports"] == [
        {"owner": "entry.tsx", "specifier": "@local/helper", "resolved": "helpers/helper.ts"},
        {"owner": "index.html", "specifier": "/entry.tsx", "html": True, "resolved": "entry.tsx"},
    ]
    helper = next(row for row in manifest["files"] if row["path"] == "helpers/helper.ts")
    assert (helper["first_line"], helper["last_line"], helper["bytes"]) == (1, 1, 51)


@pytest.mark.parametrize("source,message", [
    ('import "./missing";', "unresolved import ./missing"),
    ("import(name);", "computed import"),
    ('import.meta.glob("./*.ts");', "import.meta.glob"),
    ('import "./../../outside";', "leaves application directory"),
])
def test_unresolved_imports_are_errors(inputs, source, message):
    (inputs[0] / "entry.tsx").write_text(source)
    with pytest.raises(EvidenceError, match=message):
        bundle(*inputs)
    assert message.split(" ")[0] in (inputs[3] / "source-manifest.json").read_text()


def test_missing_context_and_symlink_are_errors(inputs):
    inputs[1].unlink()
    with pytest.raises(EvidenceError, match="public.json"):
        bundle(*inputs)
    (inputs[0] / "helpers/helper.ts").unlink()
    (inputs[0] / "helpers/helper.ts").symlink_to(inputs[0] / "entry.tsx")
    with pytest.raises(EvidenceError, match="Symlink evidence"):
        bundle(*inputs)


def test_oversize_rejects_full_file(inputs):
    (inputs[0] / "entry.tsx").write_text("x" * 400001)
    with pytest.raises(EvidenceError, match="oversized"):
        bundle(*inputs)
    assert not (inputs[3] / "source-evidence.txt").exists()


def test_vite_alias_and_submitted_interface(inputs):
    app, _, _, output = inputs
    (app / "entry.tsx").write_text('import { value } from "~/helper"; import abi from "./contracts/abi.json";')
    (app / "vite.config.ts").write_text(
        'import { resolve } from "node:path"; export default { resolve: { alias: { "~": resolve(__dirname, "./helpers") } } };'
    )
    (app / "contracts").mkdir()
    (app / "contracts/abi.json").write_text('[{"name":"changedSubmittedInterface"}]')
    manifest = bundle(*inputs)
    assert manifest["imports"] == [
        {"owner": "entry.tsx", "specifier": "~/helper", "resolved": "helpers/helper.ts"},
        {"owner": "entry.tsx", "specifier": "./contracts/abi.json", "resolved": "contracts/abi.json"},
        {"owner": "vite.config.ts", "specifier": "node:path", "resolved": "builtin:node:path"},
        {"owner": "index.html", "specifier": "/entry.tsx", "html": True, "resolved": "entry.tsx"},
    ]
    assert '1: [{"name":"changedSubmittedInterface"}]' in (output / "source-evidence.txt").read_text()


def test_local_extended_configuration(inputs):
    app, _, _, _ = inputs
    (app / "config").mkdir()
    (app / "config/base.json").write_text('{"compilerOptions":{"baseUrl":"..","paths":{"@local/*":["helpers/*"]}}}')
    (app / "tsconfig.json").write_text('{"extends":"./config/base.json","compilerOptions":{"strict":true}}')
    assert bundle(*inputs)["imports"] == [
        {"owner": "entry.tsx", "specifier": "@local/helper", "resolved": "helpers/helper.ts"},
        {"owner": "index.html", "specifier": "/entry.tsx", "html": True, "resolved": "entry.tsx"},
    ]


def test_total_input_limit_and_local_package_boundary(inputs):
    app, _, _, output = inputs
    (app / "package.json").write_text('{"dependencies":{"local-tools":"file:../private"}}')
    (app / "entry.tsx").write_text('import "local-tools";')
    with pytest.raises(EvidenceError, match="local package dependency"):
        bundle(*inputs)
    for name in ("one.js", "two.js", "three.js"):
        (app / name).write_text("// " + "x" * 399990)
    with pytest.raises(EvidenceError, match="total input limit"):
        bundle(*inputs)
    assert not (output / "source-evidence.txt").exists()


def test_submitted_context_is_separate_and_original_symlink_works(inputs):
    app, public, _, output = inputs
    (app / "entry.tsx").write_text('import context from "./chain_context.json"; export const target = context.governor;')
    submitted = app / "chain_context.json"
    submitted.symlink_to(public)
    manifest = bundle(*inputs)
    assert manifest["imports"][0]["resolved"] == "chain_context.json"
    submitted.unlink()
    changed = json.loads(public.read_text())
    changed["governor"] = "0x" + "f" * 40
    changed["featureEnabled"] = False
    submitted.write_text(json.dumps(changed))
    manifest = bundle(*inputs)
    evidence = (output / "source-evidence.txt").read_text()
    assert '"featureEnabled": false' in evidence
    assert "0xffffffffffffffffffffffffffffffffffffffff" in evidence
    assert {row["path"] for row in manifest["files"]} >= {"chain_context.json", "public-deployment/chain_context.json"}
    submitted.unlink()
    with pytest.raises(EvidenceError, match="unresolved import ./chain_context.json"):
        bundle(*inputs)


@pytest.mark.parametrize("html", [
    '<script type="module" src="./build/helper.js"></script>',
    '<script type="module">import "./build/helper.js";</script>',
])
def test_html_cannot_hide_an_omitted_script(inputs, html):
    app, _, _, _ = inputs
    (app / "index.html").write_text(html)
    (app / "build").mkdir()
    (app / "build/helper.js").write_text('document.body.textContent = "workflow";')
    with pytest.raises(EvidenceError, match="unresolved import ./build/helper.js"):
        bundle(*inputs)


@pytest.mark.parametrize("version", ["../local-tools", "./local-tools", "/tmp/local-tools", "file:../local-tools", "link:../local-tools"])
def test_local_package_references_cannot_escape_evidence(inputs, version):
    app, _, _, _ = inputs
    (app / "package.json").write_text(json.dumps({"dependencies": {"local-tools": version}}))
    (app / "entry.tsx").write_text('import "local-tools";')
    with pytest.raises(EvidenceError, match="local package dependency"):
        bundle(*inputs)
