from pathlib import Path
import importlib.util
import json
import shutil
import subprocess
import sys

import pytest

from ethevals.trial_rows import fold_rows, read_rows, write_rows
from ethevals.images.tag import BUILD_INPUTS, image_tag
from test_publish import ReleaseGitHub, recorded_row


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("ci", ROOT / "scripts/ci.py")
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


def test_pr_checks_run_harbor_without_the_removed_public_tasks(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: calls.append((args, kwargs)))
    monkeypatch.setattr(sys, "argv", ["ci.py", "checks", "--output", str(tmp_path)])
    assert ci.main() == 0
    assert calls == [
        *((('docker', 'build', '--file', ROOT / 'runner/ethevals/images' / dockerfile,
            '--tag', 'ghcr.io/buidlguidl/' + image_tag(image=name), ROOT / 'runner/ethevals/images'), {})
          for name, (dockerfile, *_) in BUILD_INPUTS.items()),
        ((sys.executable, "-m", "ethevals.cli", "free-check", "--output", tmp_path / "harbor"), {}),
        ((sys.executable, "-m", "pytest", "-q"), {}),
        ((sys.executable, "-m", "pytest", "-q", "--run-docker", "-m", "docker"), {}),
        *((('pnpm', task), {"cwd": "site"}) for task in ("test", "typecheck", "lint", "build")),
    ]


def test_pr_check_parts_cover_the_full_job(tmp_path, monkeypatch):
    def calls(*argv):
        recorded = []
        monkeypatch.setattr(ci, "command", lambda *args, **kwargs: recorded.append(repr((args, kwargs))))
        monkeypatch.setattr(sys, "argv", ["ci.py", "checks", "--output", str(tmp_path), *argv])
        assert ci.main() == 0
        return recorded

    docker_proofs = repr(((sys.executable, "-m", "pytest", "-q", "--run-docker", "-m", "docker"), {}))
    sharded = repr(((sys.executable, "-m", "pytest", "-q", "--run-docker", "-m", "docker", "--shard=2/3"), {}))
    unit = calls("--part", "unit")
    free = calls("--part", "free")
    docker = calls("--part", "docker", "--shard", "2/3")
    assert unit[0] == repr(((sys.executable, "-m", "ethevals.cli", "lint"), {}))
    assert docker[-1] == sharded
    assert set(calls()) == {*unit[1:], *free, *docker[:-1], docker_proofs}


def test_docker_shards_split_the_proofs_without_gaps_or_repeats():
    def collect(*argv):
        result = subprocess.run([sys.executable, "-m", "pytest", "--collect-only", "-q", "--run-docker", "-m", "docker",
                                 *argv], cwd=ROOT, capture_output=True, text=True, check=True)
        return [line for line in result.stdout.splitlines() if "::" in line]

    everything = collect()
    shards = [collect(f"--shard={index}/3") for index in (1, 2, 3)]
    assert len(everything) > 3 and all(shards)
    assert sorted(sum(shards, [])) == sorted(everything)


def test_release_dry_run_stages_tasks_without_remote_writes(tmp_path, monkeypatch, capsys):
    source = ROOT / "runner/tests/fixtures/harbor/concepts/question"
    shutil.copytree(source, tmp_path / "tasks/concepts/question")
    monkeypatch.chdir(tmp_path)
    calls = []

    def external(*args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="a" * 40 + "\n")

    monkeypatch.setattr(ci, "command", external)
    monkeypatch.setattr(sys, "argv", ["ci.py", "release", "--output", str(tmp_path / "dataset"), "--license", "mit"])
    assert ci.main() == 0
    assert calls == [("git", "rev-parse", "HEAD")]
    assert (tmp_path / "dataset/tasks/concepts--question/tests/test.sh").read_bytes() == (source / "tests/test.sh").read_bytes()
    assert '"dry_run": true' in capsys.readouterr().out


def publish_images(monkeypatch, readable, public_push=True):
    """Publish shared images against a fake GHCR whose anonymous readers see the `readable` tags.

    Returns the publish call, the build commands it sent, and the Docker configs its reads used.
    """
    import argparse

    builds, configs = [], []

    def external(*args, **kwargs):
        if args[3:5] == ("manifest", "inspect"):
            assert args[:2] == ("docker", "--config")
            assert list(Path(args[2]).iterdir()) == []
            configs.append(Path(args[2]))
            if args[5] not in readable:
                raise subprocess.CalledProcessError(1, args)
        elif args[:3] == ("docker", "buildx", "build"):
            builds.append(args)
            if public_push:
                readable.add(args[args.index("--tag") + 1])
        else:
            raise AssertionError(args)

    monkeypatch.setattr(ci, "command", external)
    return lambda: ci.images(argparse.Namespace(publish=True)), builds, configs


def test_image_publication_uses_the_same_tags_as_local_builds(monkeypatch):
    import argparse

    local = []
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: local.append(args))
    assert ci.images(argparse.Namespace(publish=False)) == 0
    publish, builds, configs = publish_images(monkeypatch, set())
    assert publish() == 0
    assert builds == [("docker", "buildx", "build", "--platform", "linux/amd64,linux/arm64", "--push", *args[2:])
                      for args in local]
    assert configs and not any(config.exists() for config in configs)


def test_publication_builds_only_tags_that_are_not_published(monkeypatch):
    quiz, chain = ("ghcr.io/buidlguidl/" + image_tag(image=name) for name in ("quiz", "chain"))
    tags = lambda builds: [args[args.index("--tag") + 1] for args in builds]
    publish, builds, _ = publish_images(monkeypatch, {quiz})
    assert publish() == 0
    assert tags(builds) == [chain]
    publish, builds, _ = publish_images(monkeypatch, {quiz, chain})
    assert publish() == 0
    assert builds == []


def test_private_images_fail_publication_before_it_can_continue(monkeypatch):
    _, builds, _ = publish_images(monkeypatch, set(), public_push=False)
    monkeypatch.setattr(sys, "argv", ["ci.py", "images", "--publish"])
    with pytest.raises(SystemExit) as exit:
        ci.main()
    assert exit.value.code != 0
    assert len(builds) == len(BUILD_INPUTS)


def test_one_build_input_entry_adds_an_image_to_builds_and_lint(tmp_path, monkeypatch):
    import argparse
    from ethevals.images import tag
    from ethevals.cli import main
    from test_jobs import task_folder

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
    dockerfile.write_text("FROM ghcr.io/buidlguidl/ethevals-browser:stale\n")
    with pytest.raises(SystemExit) as error:
        main(["lint", "--tasks", str(task)])
    assert error.value.code == 2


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


QUIZ = "ghcr.io/buidlguidl/" + image_tag(image="quiz")
CHAIN = "ghcr.io/buidlguidl/" + image_tag(image="chain")
QUIZ_TASK = "tasks/concepts/accounts-1271-permit2-cross-account-replay"
CHAIN_TASK = "tasks/act/vault-v2-market-exit"


def test_trial_jobs_pull_only_the_published_images_their_tasks_name(tmp_path, monkeypatch):
    assert planned_job_images(tmp_path, monkeypatch, [QUIZ_TASK], {QUIZ, CHAIN}) == [("pull", QUIZ)]
    assert planned_job_images(tmp_path / "chain", monkeypatch, [CHAIN_TASK], {QUIZ, CHAIN}, "--regrade") == [
        ("pull", CHAIN)]


def test_trial_jobs_build_an_image_that_is_not_published_yet(tmp_path, monkeypatch):
    assert planned_job_images(tmp_path, monkeypatch, [QUIZ_TASK, CHAIN_TASK], {QUIZ}) == [
        ("pull", QUIZ), ("pull", CHAIN), ("build", CHAIN)]


@pytest.mark.parametrize("image", ["redis:7-alpine", "ghcr.io/buidlguidl/ethevals-task-owned:latest"])
def test_task_owned_image_passes_ci_image_checks_and_lint(tmp_path, monkeypatch, image):
    import argparse
    from ethevals.cli import main
    from test_jobs import task_folder

    task = task_folder(tmp_path)
    (task / "environment/Dockerfile").write_text(f"FROM {image}\n")
    monkeypatch.setattr(ci, "command", lambda *args, **kwargs: None)
    assert ci.images(argparse.Namespace(publish=False)) == 0
    assert main(["lint", "--tasks", str(task)]) == 0


def test_release_uploads_the_staged_tree_and_tags_its_hf_commit(tmp_path, monkeypatch):
    import argparse

    shutil.copytree(ROOT / "runner/tests/fixtures/harbor/concepts/question", tmp_path / "tasks/concepts/question")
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
    assert (tmp_path / "dataset/tasks/concepts--question/solution/solve.sh").read_bytes() == (
        ROOT / "runner/tests/fixtures/harbor/concepts/question/solution/solve.sh").read_bytes()


def test_pending_results_branch_resumes_and_pr_appends_without_force(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GH_TOKEN", "inert-test-token")
    ci.command("git", "init", "-b", "main", capture_output=True)
    ci.command("git", "config", "user.name", "Test")
    ci.command("git", "config", "user.email", "test@example.org")
    rows = Path("results/rows.jsonl")
    first = {"schema_version": 8, "task_id": "concepts/a", "task_hash": "a", "trial": 1, "status": "passed", "retry": 0,
             "instruction_hash": "i", "environment_hash": "e", "checks_hash": "c"}
    second = {**first, "trial": 2, "status": "error", "retry": 0}
    Path("source.txt").write_text("old source")
    write_rows(rows, [first])
    ci.command("git", "add", ".")
    ci.command("git", "commit", "-m", "Main results", capture_output=True)
    main = ci.command("git", "rev-parse", "HEAD", capture_output=True).stdout.strip()
    write_rows(rows, [first, second])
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
    assert [(r["trial"], r["status"], r.get("retry")) for r in read_rows(rows)] == [(1, "passed", 0), (2, "error", 0)]
    write_rows(rows, fold_rows(read_rows(rows), [{**second, "status": "failed", "retry": 1}]))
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
    assert [(r["trial"], r["status"]) for r in map(json.loads, saved.splitlines())] == [(1, "passed"), (2, "failed")]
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
