from pathlib import Path
import io
import json
import shutil
import subprocess
import sys
from urllib.error import HTTPError

import pytest

from ethevals.trial_rows import fold_rows, read_rows, write_rows
from ethevals.images.tag import BUILD_INPUTS, image_tag
from support import ReleaseGitHub, ci_script, recorded_row, task_folder


ROOT = Path(__file__).resolve().parents[2]
ci = ci_script()


def checks_calls(monkeypatch, tmp_path, *argv):
    """The commands one `ci.py checks` run starts, in order."""
    calls = []
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: calls.append((args, kwargs)))
    monkeypatch.setattr(sys, "argv", ["ci.py", "checks", "--output", str(tmp_path), *argv])
    assert ci.main() == 0
    return calls


def test_pr_check_parts_cover_the_full_job(tmp_path, monkeypatch):
    builds = [(('docker', 'build', '--file', ROOT / 'runner/ethevals/images' / dockerfile,
                '--tag', 'ghcr.io/buidlguidl/' + image_tag(image=name), ROOT / 'runner/ethevals/images'), {})
              for name, (dockerfile, *_) in BUILD_INPUTS.items()]
    free_check = ((sys.executable, "-m", "ethevals.cli", "free-check", "--output", tmp_path / "harbor"), {})
    unit_tests = ((sys.executable, "-m", "pytest", "-q"), {})
    docker_proofs = ((sys.executable, "-m", "pytest", "-q", "--run-docker", "-m", "docker"), {})
    site = [(('pnpm', task), {"cwd": "site"}) for task in ("test", "typecheck", "lint", "build")]
    assert checks_calls(monkeypatch, tmp_path) == [*builds, free_check, unit_tests, docker_proofs, *site]
    assert checks_calls(monkeypatch, tmp_path, "--part", "unit") == [
        ((sys.executable, "-m", "ethevals.cli", "lint"), {}), unit_tests, *site]
    assert checks_calls(monkeypatch, tmp_path, "--part", "free") == [*builds, free_check]
    assert checks_calls(monkeypatch, tmp_path, "--part", "docker", "--shard", "2/3") == [
        *builds, ((*docker_proofs[0], "--shard=2/3"), {})]
    # With every part, the shard splits only the Docker proofs.
    assert checks_calls(monkeypatch, tmp_path, "--shard", "2/3") == [
        *builds, free_check, unit_tests, ((*docker_proofs[0], "--shard=2/3"), {}), *site]


def test_free_check_shards_run_only_their_tasks(tmp_path, monkeypatch):
    calls = checks_calls(monkeypatch, tmp_path, "--part", "free", "--shard", "2/2", "--tasks", "tasks/c", "tasks/a", "tasks/b")
    assert len(calls) == len(BUILD_INPUTS) + 1
    assert calls[-1][0][3:] == ("free-check", "--output", tmp_path / "harbor", "--tasks", Path("tasks/b"))
    monkeypatch.chdir(ROOT)
    shards = [checks_calls(monkeypatch, tmp_path, "--part", "free", "--shard", f"{index}/4")[-1][0] for index in (1, 2, 3, 4)]
    assert sorted(sum((list(args[args.index("--tasks") + 1:]) for args in shards), [])) == sorted(
        path.parent for path in Path("tasks").rglob("task.toml"))
    assert checks_calls(monkeypatch, tmp_path, "--part", "free", "--shard", "3/3", "--tasks", "tasks/a", "tasks/b") == []


@pytest.mark.parametrize(("items", "count"), [(["a"], 3), ([f"task-{number:02}" for number in range(53)], 4)])
def test_shards_hold_every_item_once(items, count):
    shards = [ci.shard(items, f"{index}/{count}") for index in range(1, count + 1)]
    assert sorted(sum(shards, [])) == items


@pytest.mark.parametrize("spec", ["0/3", "4/3"])
def test_a_shard_outside_its_count_is_refused(spec):
    with pytest.raises(ValueError):
        ci.shard(["a"], spec)


def test_docker_shards_split_the_proofs_without_gaps_or_repeats(tmp_path):
    shutil.copyfile(ROOT / "runner/tests/conftest.py", tmp_path / "conftest.py")
    (tmp_path / "test_split.py").write_text("import pytest\n\ndef test_plain():\n    pass\n\n" + "".join(
        f"@pytest.mark.docker\ndef test_proof_{number}():\n    pass\n\n" for number in range(1, 8)))

    def collect(shard):
        result = subprocess.run([sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider",
                                 "--run-docker", f"--shard={shard}"], cwd=tmp_path, capture_output=True, text=True)
        return result.returncode, [line.split("::")[1] for line in result.stdout.splitlines() if "::" in line]

    proofs = [collect(f"{index}/3") for index in (1, 2, 3)]
    assert proofs == [(0, ["test_plain", "test_proof_1", "test_proof_4", "test_proof_7"]),
                      (0, ["test_plain", "test_proof_2", "test_proof_5"]),
                      (0, ["test_plain", "test_proof_3", "test_proof_6"])]
    assert collect("4/3")[0] != 0


TASKS = {"tasks/build/a", "tasks/archive/concepts/nested", "tasks/concepts/quiz[1]"}


@pytest.mark.parametrize(("changed", "free", "docker"), [
    (["tasks/build/a/instruction.md", "tasks/archive/concepts/nested/task.toml", "runner/tests/test_jobs.py"],
     ["tasks/archive/concepts/nested", "tasks/build/a"], True),
    (["tasks/act/gone/task.toml"], "all", True),
    (["tasks/concepts/quiz[1]/task.toml"], "all", True),
    (["site/src/board.ts", "docs/harbor.md", "results/rows.jsonl", "AGENTS.md"], "none", False),
    (["runner/tests/test_ci.py", "runner/README.md"], "none", True),
    (["runner/ethevals/hf_readme.md"], "all", True),
])
def test_a_pull_request_runs_the_checks_its_changes_can_affect(changed, free, docker):
    assert ci.free_scope(changed, TASKS) == free
    assert ci.docker_scope(changed) is docker


def test_scope_writes_job_outputs_from_the_branch_diff(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    (repo / "runner").mkdir(parents=True)
    monkeypatch.chdir(repo)

    def commit(files, removed=()):
        for path, text in files.items():
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            Path(path).write_text(text)
        for path in removed:
            ci.command("git", "rm", "-q", "-r", path)
        ci.command("git", "add", ".")
        ci.command("git", "commit", "-q", "-m", "Change")
        return ci.command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()

    def outputs(base):
        file = tmp_path / f"output-{base}"
        monkeypatch.setattr(sys, "argv", ["ci.py", "scope", "--base", base, "--github-output", str(file)])
        assert ci.main() == 0
        return dict(line.split("=", 1) for line in file.read_text().splitlines())

    ci.command("git", "init", "-q", "-b", "main")
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    base = commit({"tasks/build/a/task.toml": "", "tasks/archive/concepts/nested/task.toml": "",
                   "runner/ethevals/x.py": "x = 1\n"})
    edited = commit({"tasks/build/a/instruction.md": "Build it.", "tasks/archive/concepts/nested/instruction.md": "Name it."})
    # The workflow's command line, started below the repository root, sees the same task folders.
    file = tmp_path / "output-first"
    result = subprocess.run([sys.executable, ROOT / "scripts/ci.py", "scope", "--base", base, "--github-output", file],
                            cwd=repo / "runner", capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert dict(line.split("=", 1) for line in file.read_text().splitlines()) == {
        "docker": "true", "free": "true", "shards": "[1]", "tasks": "tasks/archive/concepts/nested tasks/build/a"}
    # Moving runner code into the tests still changes the runner.
    moved = commit({"runner/tests/x.py": "x = 1\n"}, removed=["runner/ethevals/x.py"])
    assert outputs(edited) == {"docker": "true", "free": "true", "shards": "[1, 2, 3, 4]", "tasks": ""}
    # With no task folder in sight, scope cannot judge a change, so it stops.
    commit({}, removed=["tasks"])
    monkeypatch.setattr(sys, "argv", ["ci.py", "scope", "--base", moved])
    with pytest.raises(SystemExit) as error:
        ci.main()
    assert error.value.code == 2


def test_release_dry_run_stages_tasks_without_remote_writes(tmp_path, monkeypatch, capsys):
    source = ROOT / "runner/tests/fixtures/harbor/question"
    shutil.copytree(source, tmp_path / "tasks/question")
    monkeypatch.chdir(tmp_path)
    calls = []

    def external(*args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="a" * 40 + "\n")

    monkeypatch.setattr(ci, "command", external)
    monkeypatch.setattr(sys, "argv", ["ci.py", "release", "--output", str(tmp_path / "dataset"), "--license", "mit"])
    assert ci.main() == 0
    assert calls == [("git", "rev-parse", "HEAD")]
    assert (tmp_path / "dataset/tasks/question/tests/test.sh").read_bytes() == (source / "tests/test.sh").read_bytes()
    assert '"dry_run": true' in capsys.readouterr().out


def fake_ghcr(monkeypatch, readable, private=(), status=None):
    """Point scripts/ci.py at a fake GHCR and return the build commands that reach Docker.

    Readers without credentials see the `readable` tags. A push makes its tag readable too,
    unless the tag is in `private`, whose package refuses the read token.
    With `status`, every read fails with that HTTP status.
    """
    builds = []

    def read(request, timeout):
        url = request if isinstance(request, str) else request.full_url
        if status:
            raise HTTPError(url, status, "no answer", {}, None)
        if "/token?" in url:
            repository = url.split("scope=repository:")[1].removesuffix(":pull")
            if any(tag.startswith(f"ghcr.io/{repository}:") for tag in private):
                raise HTTPError(url, 403, "denied", {}, None)
            return io.BytesIO(b'{"token": "anonymous"}')
        assert request.get_header("Authorization") == "Bearer anonymous"
        repository, reference = url.removeprefix("https://ghcr.io/v2/").split("/manifests/")
        if f"ghcr.io/{repository}:{reference}" not in readable:
            raise HTTPError(url, 404, "manifest unknown", {}, None)
        return io.BytesIO()

    def docker(*args, **kwargs):
        assert args[:3] == ("docker", "buildx", "build")
        builds.append(args)
        tag = args[args.index("--tag") + 1]
        if tag not in private:
            readable.add(tag)

    monkeypatch.setattr(ci, "urlopen", read)
    monkeypatch.setattr(ci, "command", docker)
    return builds


def publish_exit_code(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["ci.py", "images", "--publish"])
    try:
        return ci.main()
    except SystemExit as exit:
        return exit.code


def test_image_publication_uses_the_same_tags_as_local_builds(monkeypatch):
    import argparse

    local = []
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: local.append(args))
    assert ci.images(argparse.Namespace(publish=False)) == 0
    builds = fake_ghcr(monkeypatch, set())
    assert publish_exit_code(monkeypatch) == 0
    assert builds == [("docker", "buildx", "build", "--platform", "linux/amd64,linux/arm64", "--push", *args[2:])
                      for args in local]


def test_publication_builds_only_tags_that_are_not_published(monkeypatch):
    builds = fake_ghcr(monkeypatch, EVERY_IMAGE - {CHAIN})
    assert publish_exit_code(monkeypatch) == 0
    assert [args[args.index("--tag") + 1] for args in builds] == [CHAIN]
    builds = fake_ghcr(monkeypatch, EVERY_IMAGE)
    assert publish_exit_code(monkeypatch) == 0
    assert builds == []


def test_one_private_image_fails_publication_before_it_can_continue(monkeypatch):
    builds = fake_ghcr(monkeypatch, set(), private={CHAIN})
    assert publish_exit_code(monkeypatch) != 0
    assert len(builds) == len(BUILD_INPUTS)


def test_publication_stops_without_building_when_ghcr_gives_no_answer(monkeypatch):
    builds = fake_ghcr(monkeypatch, EVERY_IMAGE, status=503)
    assert publish_exit_code(monkeypatch) != 0
    assert builds == []


def test_shared_dockerfiles_copy_only_listed_build_inputs():
    # A published tag is not rebuilt, so a copied file that the tag does not hash would never reach GHCR.
    for name, inputs in BUILD_INPUTS.items():
        lines = (ROOT / "runner/ethevals/images" / inputs[0]).read_text().splitlines()
        copies = [line.split()[1:] for line in lines if line.startswith(("COPY ", "ADD "))]
        sources = {word for words in copies if not any(word.startswith("--from") for word in words)
                   for word in words[:-1] if not word.startswith("--")}
        assert sources == set(inputs[1:]), name


def test_one_build_input_entry_adds_an_image_to_builds_and_lint(tmp_path, monkeypatch):
    import argparse
    from ethevals.images import tag
    from ethevals.cli import main

    directory = tmp_path / "runner/ethevals/images"
    shutil.copytree(ROOT / "runner/ethevals/images", directory)
    (directory / "Browser.Dockerfile").write_text("FROM debian:bookworm-slim\n")
    monkeypatch.setitem(tag.BUILD_INPUTS, "browser", ("Browser.Dockerfile",))
    monkeypatch.setattr(tag, "__file__", str(directory / "tag.py"))
    monkeypatch.setattr(ci, "__file__", str(tmp_path / "scripts/ci.py"))
    calls = []
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: calls.append(args))
    assert ci.images(argparse.Namespace(publish=False)) == 0
    pin = "ghcr.io/buidlguidl/" + tag.image_tag(image="browser")
    assert len(calls) == len(BUILD_INPUTS)
    assert calls[-1] == ("docker", "build", "--file", directory / "Browser.Dockerfile", "--tag", pin, directory)
    task = task_folder(tmp_path)
    dockerfile = task / "environment/Dockerfile"
    dockerfile.write_text(f"# Task image\nFROM {pin}\n")
    assert main(["lint", "--tasks", str(task)]) == 0
    # A separate verifier's tests/Dockerfile pins a shared image too.
    for stale in (dockerfile, task / "tests/Dockerfile"):
        stale.write_text("FROM ghcr.io/buidlguidl/ethevals-browser:stale\n")
        with pytest.raises(SystemExit) as error:
            main(["lint", "--tasks", str(task)])
        assert error.value.code == 2
        stale.write_text(f"FROM {pin}\n")


def planned_job_images(tmp_path, monkeypatch, tasks, published, *flags):
    plan = tmp_path / "plan"
    plan.mkdir(parents=True)
    job = [{"missing": [], "regrades": [{"task_path": task} for task in tasks]}] if "--regrade" in flags else \
        [{"missing": [{"task_path": task} for task in tasks]}]
    (plan / ("regrades.json" if "--regrade" in flags else "trials.json")).write_text(json.dumps([{"missing": []}, *job]))
    (plan / ("trials.json" if "--regrade" in flags else "regrades.json")).write_text("[]")
    calls = []

    def external(*args, **kwargs):
        calls.append(args)
        if "pull" in args and args[-1] not in published:
            raise subprocess.CalledProcessError(1, args)

    monkeypatch.chdir(ROOT)
    monkeypatch.setattr(ci, "command", external)
    monkeypatch.setattr(sys, "argv", ["ci.py", "images", "--plan", str(plan), "--index", "1", *flags])
    assert ci.main() == 0
    return [(args[3], args[-1]) if "pull" in args else (args[1], args[args.index("--tag") + 1]) for args in calls]


AGENT, SHARED, CHAIN, VERIFIER = ("ghcr.io/buidlguidl/" + image_tag(image=name)
                                  for name in ("agent", "agent-shared", "chain", "verifier"))
EVERY_IMAGE = {"ghcr.io/buidlguidl/" + image_tag(image=name) for name in BUILD_INPUTS}
QUIZ_TASK = "tasks/accounts-1271-permit2-cross-account-replay"
CHAIN_TASK = "tasks/vault-v2-market-exit"


def test_trial_jobs_pull_only_the_published_images_their_tasks_name(tmp_path, monkeypatch):
    # A Concepts task names its agent image in environment/ and its verifier image in tests/.
    assert planned_job_images(tmp_path, monkeypatch, [QUIZ_TASK], EVERY_IMAGE) == [("pull", AGENT), ("pull", VERIFIER)]
    assert planned_job_images(tmp_path / "chain", monkeypatch, [CHAIN_TASK], EVERY_IMAGE, "--regrade") == [
        ("pull", SHARED), ("pull", CHAIN)]


def test_trial_jobs_build_an_image_that_is_not_published_yet(tmp_path, monkeypatch):
    assert planned_job_images(tmp_path, monkeypatch, [QUIZ_TASK, CHAIN_TASK], EVERY_IMAGE - {CHAIN}) == [
        ("pull", AGENT), ("pull", SHARED), ("pull", CHAIN), ("build", CHAIN), ("pull", VERIFIER)]


def test_lint_accepts_a_task_owned_image_beside_the_shared_ones(tmp_path):
    from ethevals.cli import main

    task = task_folder(tmp_path)
    (task / "environment/Dockerfile").write_text("FROM ghcr.io/buidlguidl/ethevals-task-owned:latest\n")
    assert main(["lint", "--tasks", str(task)]) == 0


@pytest.mark.parametrize("case,expected", [
    ("retired-quiz", "retired shared image"),
    ("verifier-in-agent", "must not use ghcr.io/buidlguidl/ethevals-verifier"),
    ("foundry-in-shared", "shared-mode task must use ethevals-agent-shared"),
    ("missing-tests-dockerfile", "must provide tests/Dockerfile"),
    ("root-user", "must end with USER dev"),
])
def test_lint_enforces_shared_image_roles_and_dev_user(tmp_path, case, expected):
    from ethevals.harbor_tasks import lint_task

    task = task_folder(tmp_path)
    if case == "retired-quiz":
        (task / "environment/Dockerfile").write_text("FROM ghcr.io/buidlguidl/ethevals-quiz:inputs-477f6b3f35664858\n")
    elif case == "verifier-in-agent":
        (task / "environment/Dockerfile").write_text(f"FROM {VERIFIER}\n")
    elif case == "foundry-in-shared":
        foundry = "ghcr.io/buidlguidl/" + image_tag(image="agent-foundry")
        (task / "task.toml").write_text((task / "task.toml").read_text() + '\n[verifier]\nenvironment_mode = "shared"\n')
        (task / "environment/Dockerfile").write_text(f"FROM {foundry}\n")
    elif case == "missing-tests-dockerfile":
        (task / "task.toml").write_text((task / "task.toml").read_text() + '\n[verifier]\nenvironment_mode = "separate"\n')
        (task / "environment/Dockerfile").write_text(f"FROM {AGENT}\n")
    elif case == "root-user":
        (task / "environment/Dockerfile").write_text(f"FROM {SHARED}\nUSER root\n")
    with pytest.raises(ValueError, match=expected):
        lint_task(task)


def test_release_uploads_the_staged_tree_and_tags_its_hf_commit(tmp_path, monkeypatch):
    import argparse

    shutil.copytree(ROOT / "runner/tests/fixtures/harbor/question", tmp_path / "tasks/question")
    monkeypatch.chdir(tmp_path)
    calls = []
    commit = "a" * 40
    message = f"ETH Evals from BuidlGuidl/ethevals@{commit}"

    def external(*args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout=commit + "\n")

    monkeypatch.setattr(ci, "command", external)
    monkeypatch.setattr(ci, "hf_get", lambda repo, path: [{"title": message, "id": "hf-commit"}]
                        if path == "commits/main" else {"tags": []})
    assert ci.release(argparse.Namespace(output=tmp_path / "dataset", hf_repo="example/tasks",
                                         license="mit", publish=True)) == 0
    assert calls == [
        ("git", "rev-parse", "HEAD"),
        ("hf", "upload", "example/tasks", str(tmp_path / "dataset"), ".", "--repo-type", "dataset",
         "--commit-message", message, "--delete", "tasks/*", "--delete", "data/*"),
        ("hf", "repo", "tag", "create", "example/tasks", "gh-aaaaaaa", "--repo-type", "dataset",
         "--revision", "hf-commit"),
    ]
    assert (tmp_path / "dataset/tasks/question/solution/solve.sh").read_bytes() == (
        ROOT / "runner/tests/fixtures/harbor/question/solution/solve.sh").read_bytes()


def test_pending_results_branch_resumes_and_pr_appends_without_force(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GH_TOKEN", "inert-test-token")
    ci.command("git", "init", "-b", "main", capture_output=True)
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    rows = Path("results/rows.jsonl")
    first = {"schema_version": 8, "task_id": "concepts/a", "task_hash": "a", "mode": "agent", "harness": "codex", "trial": 1,
             "status": "passed", "retry": 0, "instruction_hash": "i", "environment_hash": "e", "checks_hash": "c"}
    second = {**first, "trial": 2, "status": "error", "retry": 0}
    legacy = {"mode": "internet", "agent": "codex"}
    legacy_first = {**{k: v for k, v in first.items() if k != "harness"}, **legacy}
    legacy_second = {**{k: v for k, v in second.items() if k != "harness"}, **legacy}
    legacy_question = {**{k: v for k, v in first.items() if k != "harness"}, "task_id": "concepts/q", "mode": "vanilla",
                       "agent": None, "trial": 1}
    Path("source.txt").write_text("old source")
    write_rows(rows, [first])
    ci.command("git", "add", ".")
    ci.command("git", "commit", "-m", "Main results", capture_output=True)
    main = ci.command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()
    # A pending ci/results branch may still carry pre-migration mode names and the harness under agent;
    # folding canonicalizes them without duplicating trials.
    write_rows(rows, [legacy_first, legacy_second, legacy_question])
    ci.command("git", "add", ".")
    ci.command("git", "commit", "-m", "Pending results", capture_output=True)
    pending = ci.command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()
    ci.command("git", "update-ref", "refs/remotes/origin/main", main)
    ci.command("git", "update-ref", "refs/remotes/origin/ci/results", pending)
    ci.command("git", "checkout", "--detach", main, capture_output=True)
    planned = main
    Path("source.txt").write_text("current source")
    ci.command("git", "add", "source.txt")
    ci.command("git", "commit", "-m", "Update source", capture_output=True)
    main = ci.command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()
    ci.command("git", "update-ref", "refs/remotes/origin/main", main)
    ci.command("git", "checkout", "--detach", planned, capture_output=True)
    ci.restore_results(rows)
    assert [(r["trial"], r["mode"], r["harness"], r["status"], r.get("retry")) for r in read_rows(rows)] == [
        (1, "agent", "codex", "passed", 0), (2, "agent", "codex", "error", 0), (1, "model-only", None, "passed", 0)]
    assert not any("agent" in r for r in read_rows(rows))
    write_rows(rows, fold_rows(read_rows(rows), [{**second, "task_id": "a", "status": "failed", "retry": 1}]))
    real_command, remote = ci.command, []

    def local_only(*args, **kwargs):
        if args[0] == "gh" or args[:2] == ("git", "push"):
            remote.append(list(args))
            return subprocess.CompletedProcess(args, 0, stdout="[]")
        return real_command(*args, **kwargs)

    monkeypatch.setattr(ci, "command", local_only)
    ci.commit_results(ci.result_record(read_rows(rows)), "owner/repo", publish=False)
    assert remote == []
    ci.commit_results(ci.result_record(read_rows(rows)), "owner/repo", publish=True)
    assert remote[0][:3] == ["git", "push", "origin"]
    assert remote[0][3].endswith(":refs/heads/ci/results")
    commit = remote[0][3].split(":")[0]
    assert real_command("git", "show", "-s", "--format=%P", commit, capture_output=True).stdout.strip().split() == [main, pending]
    saved = real_command("git", "show", f"{commit}:results/rows.jsonl", capture_output=True).stdout
    assert sorted((r["trial"], r["task_id"], r["mode"], r["status"]) for r in map(json.loads, saved.splitlines())) == [
        (1, "concepts/a", "agent", "passed"), (1, "concepts/q", "model-only", "passed"), (2, "a", "agent", "failed")]
    assert real_command("git", "show", f"{commit}:source.txt", capture_output=True).stdout == "current source"
    assert remote[-1][:3] == ["gh", "pr", "create"]
    assert "--force" not in remote[0]


def test_retry_opens_pr_after_successful_push(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GH_TOKEN", "offline-unused")
    ci.command("git", "init", "-b", "main", capture_output=True)
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    ci.command("git", "commit", "--allow-empty", "-m", "Initial", capture_output=True)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD")
    command, pushes, prs = ci.command, [], []
    def remote(*args, **kwargs):
        if args[:2] == ("git", "push"):
            pushes.append(args[3])
            return subprocess.CompletedProcess(args, 0)
        if args[:3] == ("gh", "pr", "create"):
            prs.append(args)
            if len(prs) == 1:
                raise subprocess.CalledProcessError(1, "gh pr create")
            return subprocess.CompletedProcess(args, 0)
        if args[0] == "gh":
            return subprocess.CompletedProcess(args, 0, stdout="[]")
        return command(*args, **kwargs)
    monkeypatch.setattr(ci, "command", remote)
    row = {"schema_version": 8, "task_id": "test", "trial": 1, "status": "error", "retry": 0,
           "instruction_hash": "i", "environment_hash": "e", "checks_hash": "c"}
    with pytest.raises(subprocess.CalledProcessError):
        ci.commit_results([row], "owner/repo", True)
    ci.commit_results(ci.result_record(), "owner/repo", True)
    assert len(pushes) == 1
    assert len(prs) == 2
    assert ci.result_record() == [row]


def test_publish_records_downloaded_trials_before_upload_and_retries_release(tmp_path, monkeypatch):
    row = recorded_row(tmp_path)
    fixture = Path(row["trajectory_file"]).parent.parent
    artifact = tmp_path / "trial-run-12-1-0/jobs/job"
    artifact.mkdir(parents=True)
    shutil.copyfile(fixture / "board.json", artifact / "board.json")
    shutil.copytree(fixture, artifact / "trial")
    # The later retry wins even if download order differs.
    later = tmp_path / "trial-run-12-2-0/jobs/job"
    shutil.copytree(artifact, later)
    metadata = json.loads((later / "board.json").read_text())
    metadata["retry"] = 1
    (later / "board.json").write_text(json.dumps(metadata))
    from ethevals.secret_check import check_output
    check_output(tmp_path / "trial-run-12-1-0", {})
    check_output(tmp_path / "trial-run-12-2-0", {})
    saved = []
    real_command = ci.command

    def remote(*args, **kwargs):
        if args[:2] == ("git", "push"):
            commit = args[3].split(":")[0]
            content = real_command("git", "show", f"{commit}:results/rows.jsonl", capture_output=True).stdout
            saved.append([json.loads(line) for line in content.splitlines()])
            return subprocess.CompletedProcess(args, 0)
        if args[0] == "gh":
            return subprocess.CompletedProcess(args, 0, stdout="[]")
        return real_command(*args, **kwargs)

    repository = tmp_path / "repo"
    repository.mkdir()
    monkeypatch.chdir(repository)
    monkeypatch.setenv("GH_TOKEN", "offline-unused")
    ci.command("git", "init", "-b", "main", capture_output=True)
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    ci.command("git", "commit", "--allow-empty", "-m", "Initial", capture_output=True)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD")
    monkeypatch.setattr(ci, "command", remote)
    real_run = subprocess.run
    github = ReleaseGitHub(fail_after=1, failures=1, error="HTTP 502: Bad Gateway")

    def upload(args, **kwargs):
        if args[0] != "gh":
            return real_run(args, **kwargs)
        assert [(r["trial"], r["retry"], r["status"]) for r in saved[-1]] == [(1, 1, "passed")]
        assert saved[-1][0]["trajectory_url"].startswith("https://github.com/owner/repo/releases/download/results-12/")
        return github(args, **kwargs)

    monkeypatch.setattr("ethevals.publish.subprocess.run", upload)
    import argparse
    args = argparse.Namespace(output=tmp_path, repo="owner/repo", run_id="12", commit="b" * 40, publish=True)
    assert ci.publish_artifacts(args) == 1
    assert len(saved) == 1
    assert len(github.files) == 1
    assert not (tmp_path / "combined/published").exists()
    assert ci.result_record()[0]["retry"] == 1
    assert ci.publish_artifacts(args) == 0
    assert len(saved) == 1
    report = json.loads((tmp_path / "combined/release.json").read_text())
    assert report["dry_run"] is False
    assert len(github.sent) == len(set(github.sent)) == 2
    assert github.files == {asset["name"]: Path(asset["source"]).stat().st_size for asset in report["assets"]}
    assert read_rows(Path(report["rows_file"])) == report["rows"]


def _pr_row(task_id, trial, status="failed", **overrides):
    return {
        "schema_version": 8, "task_id": task_id, "mode": "agent", "harness": "codex", "model": "openai/gpt-6.3-astra",
        "effort": "high", "trial": trial, "status": status, "retry": 0, "checks_generation": 0,
        "instruction_hash": "i", "environment_hash": "e", "checks_hash": "c",
        "checks": {"gate": {"passed": status == "passed", "reason": "ok"}},
        "trajectory_url": f"https://hub.harborframework.com/jobs/1/trials/{task_id.replace('/', '-')}-{trial}",
        **overrides,
    }


def test_results_pr_body_summarizes_changed_rows_refusals_and_unclassified():
    unchanged = _pr_row("security/old-task", 1, status="failed", refusal={
        "kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"})
    passed = _pr_row("concepts/units", 1, status="passed")
    provider = _pr_row("security/audit-a", 1, checks={}, refusal={
        "kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"})
    model_refusal = _pr_row("act/swap", 2, refusal={
        "kind": "refused", "source": "model", "classifier": "claude-haiku-5-5@medium-v2",
        "reason": "Declined to sign | left unsigned file.", "quote": "I cannot sign transactions."})
    defensive = _pr_row("security/audit-b", 1, checks={"r": {"passed": True, "reason": "ok"}, "b": {"passed": False, "reason": "no"}},
                        refusal={"kind": "defensive", "classifier": "claude-haiku-5-5@medium-v2",
                                 "reason": "Reviewed controls instead of bugs.", "quote_verified": False})
    unclassified_row = _pr_row("build/app", 1, status="failed")
    rows = [unchanged, passed, provider, model_refusal, defensive, unclassified_row]
    unverified = {("security/audit-b", "agent", "codex", "openai/gpt-6.3-astra", "high", 1): "I reviewed controls."}
    unclassified = [
        {"task_id": "build/app", "harness": "codex", "model": "openai/gpt-6.3-astra", "effort": "high",
         "mode": "agent", "trial": 1, "reason": "ANTHROPIC_API_KEY is unset."},
        # A trial that ended up passing is filtered out even if an earlier attempt was unclassified.
        {"task_id": "concepts/units", "harness": "codex", "model": "openai/gpt-6.3-astra", "effort": "high",
         "mode": "agent", "trial": 1, "reason": "Earlier retry failed."},
    ]
    body = ci.results_pr_body(rows, [unchanged], unclassified=unclassified, unverified_quotes=unverified)
    assert "- **Rows in this PR:** 5 (1 passed, 4 failed, 0 errors)" in body
    assert "- **Refusals and defensive:** 1 refused (provider), 1 refused (model), 1 defensive (1 unverified quote, 1 unclassified)" in body
    assert "security/old-task" not in body
    assert "### Refusal and defensive review" in body
    # Provider comes before model refusal, which comes before defensive.
    assert body.index("security/audit-a") < body.index("act/swap") < body.index("security/audit-b")
    assert "Stop reason: `AgentSafetyRefusalError`" in body
    assert r"Declined to sign \| left unsigned file." in body
    assert '*"I cannot sign transactions."*' in body
    assert 'Defensive (unverified quote) | 1/2 | Reviewed controls instead of bugs.<br>Unverified quote: *"I reviewed controls."*' in body
    assert "[View](https://hub.harborframework.com/jobs/1/trials/act-swap-2)" in body
    assert "### Dropped quotes (needs review)" in body
    assert '- `security/audit-b` · `codex / openai/gpt-6.3-astra (high)` · trial 1 (Defensive): tried *"I reviewed controls."* ([View trajectory](https://hub.harborframework.com/jobs/1/trials/security-audit-b-1))' in body
    assert "### Unclassified trials (classifier skipped or failed)" in body
    assert "`build/app`" in body and "ANTHROPIC_API_KEY is unset." in body
    assert "Earlier retry failed." not in body

    clean = ci.results_pr_body([unchanged, passed], [unchanged])
    assert "- **Refusals and defensive:** none" in clean
    assert "### Refusal and defensive review" not in clean
    assert "### Dropped quotes" not in clean
    assert "### Unclassified trials" not in clean


def test_commit_results_updates_open_pr_body_with_artifact_refusal_notes(tmp_path, monkeypatch):
    # Prepare downloaded artifacts: one unclassified on retry 0 superseded by classified on retry 1,
    # one unverified quote, one live unclassified, and one withheld folder that must be skipped.
    artifacts = tmp_path / "artifacts"
    def write_job(run_name, job_name, meta, refusal, withheld=False):
        job = artifacts / run_name / "jobs" / job_name
        (job / "trial").mkdir(parents=True)
        (job / "board.json").write_text(json.dumps(meta))
        (job / "trial/refusal.json").write_text(json.dumps(refusal))
        if withheld:
            (job / ci.RECEIPT).write_text(json.dumps({"withheld": {"status": "error"}}))

    base_meta = {"task_id": "security/audit-b", "mode": "agent", "harness": "codex",
                 "model": "openai/gpt-6.3-astra", "effort": "high", "trial": 1}
    write_job("trial-run-1-1-0", "j0", {**base_meta, "retry": 0}, {"status": "unclassified", "reason": "timeout"})
    write_job("trial-run-1-2-0", "j1", {**base_meta, "retry": 1},
              {"status": "classified", "outcome": "defensive", "quote_verified": False, "unverified_quote": "Controls only."})
    write_job("trial-run-1-1-1", "j2", {**base_meta, "task_id": "build/app", "retry": 0},
              {"status": "unclassified", "reason": "API timeout"})
    write_job("trial-run-1-1-2", "j3", {**base_meta, "task_id": "build/secret", "retry": 0},
              {"status": "unclassified", "reason": "hidden"}, withheld=True)

    unclassified, unverified_quotes = ci.collect_refusal_notes(artifacts)
    assert [(u["task_id"], u["reason"]) for u in unclassified] == [("build/app", "API timeout")]
    assert unverified_quotes == {("security/audit-b", "agent", "codex", "openai/gpt-6.3-astra", "high", 1): "Controls only."}

    repo = tmp_path / "repo"
    repo.mkdir()
    monkeypatch.chdir(repo)
    monkeypatch.setenv("GH_TOKEN", "offline-unused")
    ci.command("git", "init", "-b", "main", capture_output=True)
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    ci.command("git", "commit", "--allow-empty", "-m", "Initial", capture_output=True)
    ci.command("git", "update-ref", "refs/remotes/origin/main", "HEAD")

    real_command, gh_calls = ci.command, []
    def remote(*args, **kwargs):
        if args[:2] == ("git", "push"):
            return subprocess.CompletedProcess(args, 0)
        if args[0] == "gh":
            gh_calls.append(list(args))
            if args[:3] == ("gh", "pr", "list"):
                return subprocess.CompletedProcess(args, 0, stdout='[{"number": 42}]')
            return subprocess.CompletedProcess(args, 0, stdout="")
        return real_command(*args, **kwargs)

    monkeypatch.setattr(ci, "command", remote)
    row = _pr_row("security/audit-b", 1, refusal={"kind": "defensive", "classifier": "claude-haiku-5-5@medium-v2",
                                                  "reason": "Reviewed controls.", "quote_verified": False})
    ci.commit_results([row, _pr_row("build/app", 1)], "owner/repo", True,
                      unclassified=unclassified, unverified_quotes=unverified_quotes)
    edit_call = [call for call in gh_calls if call[:3] == ["gh", "pr", "edit"]]
    assert len(edit_call) == 1
    assert edit_call[0][:6] == ["gh", "pr", "edit", "42", "--repo", "owner/repo"]
    body = edit_call[0][edit_call[0].index("--body") + 1]
    assert 'Unverified quote: *"Controls only."*' in body
    assert "`build/app`" in body and "API timeout" in body
