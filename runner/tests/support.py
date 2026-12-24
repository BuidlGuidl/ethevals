from contextlib import contextmanager, redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
from threading import Thread
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
HIDDEN = {"OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_AUTH_TOKEN", "EXA_API_KEY", "GH_TOKEN", "HF_TOKEN",
          "PYTEST_CURRENT_TEST"}


def recorded_trial(folder: Path, task: Path) -> None:
    """Replay a recorded result with Harbor's lock for the supplied task."""
    from harbor.models.task.task import Task
    from harbor.publisher.packager import Packager

    shutil.copytree(Path(__file__).parent / "fixtures/harbor/recorded-trial", folder)
    (folder / "lock.json").write_text(json.dumps({"task": {
        "name": Task(task).name, "type": "local", "digest": "sha256:" + Packager.compute_content_hash(task)[0],
    }}))


def cli(*args, cwd=ROOT):
    environment = {key: value for key, value in os.environ.items() if key not in HIDDEN}
    return subprocess.run([sys.executable, *map(str, args)], cwd=cwd, env=environment,
                          capture_output=True, text=True, timeout=60)


def in_process(*args, cwd=ROOT):
    """Run the command line cli(*args) would run, in this process: `-m ethevals.cli ...` or `scripts/ci.py ...`.

    It uses cli()'s working directory and hidden keys, captures what the command prints, and turns SystemExit
    into the exit status. Unlike a fresh interpreter, an uncaught exception reaches the test, and output that
    child processes write is not captured.
    """
    args = [str(arg) for arg in args]
    if args[:2] == ["-m", "ethevals.cli"]:
        from ethevals.cli import main
        argv, call = ["ethevals", *args[2:]], lambda: main(args[2:])
    elif Path(args[0]) == ROOT / "scripts/ci.py":
        argv, call = args, ci_script().main
    else:
        raise ValueError(f"No in-process entry point for {args[0]}")
    stdout, stderr = io.StringIO(), io.StringIO()
    environment = {key: value for key, value in os.environ.items() if key not in HIDDEN}
    directory = os.getcwd()
    with (mock.patch.dict(os.environ, environment, clear=True), mock.patch.object(sys, "argv", argv),
          redirect_stdout(stdout), redirect_stderr(stderr)):
        os.chdir(cwd)
        try:
            code = call()
        except SystemExit as exit:
            code = exit.code
        finally:
            os.chdir(directory)
    if code is not None and not isinstance(code, int):
        stderr.write(f"{code}\n")
        code = 1
    return subprocess.CompletedProcess(args, code or 0, stdout.getvalue(), stderr.getvalue())


def ci_script():
    """scripts/ci.py loaded once as a module."""
    if "ci_script" not in sys.modules:
        sys.modules["ci_script"] = load_helper("ci_script", ROOT / "scripts/ci.py")
    return sys.modules["ci_script"]


def job_config(tmp_path, paid_by="plan"):
    path = tmp_path / "job.json"
    path.write_text(json.dumps({
        "harbor_version": "0.28.0", "n_attempts": 2, "retry": {"max_retries": 1},
        "judge": {"program": "anthropic/claude-opus-5-5", "paid_by": "api_key", "key_env": "ANTHROPIC_API_KEY"},
        "modes": ["agent"],
        "models": {"local": {"name": "local/model"}},
        "agents": {"local": {"harness": "nop", "version": "1.0.0", "model": "local",
                              "paid_by": paid_by, "cost_limit_usd": 3,
                              **({"required_env": ["OFFLINE_PLAN_TOKEN"],
                                  "env": {"OFFLINE_PLAN_TOKEN": "offline-plan-token"}} if paid_by == "plan" else {})}},
    }))
    return path


def task_folder(tmp_path, pillar=None, answer=None, modes=None, name="question"):
    """A task at tasks/NAME. An explicit knowledge pillar defaults to answer=True and both modes;
    an omitted pillar keeps the default answer task under act in agent mode; any other pillar tags its checks."""
    answer = (pillar in (None, "knowledge")) if answer is None else answer
    if pillar is None:
        pillar = "act"
    if modes is None:
        modes = ["model-only", "agent"] if pillar == "knowledge" else ["agent"]
    task = tmp_path / "tasks" / name
    for folder in ["environment", "tests", "solution"]:
        (task / folder).mkdir(parents=True)
    (task / "task.toml").write_text(
        f'schema_version = "1.3"\n[task]\nname = "buidlguidl/{name}"\n'
        'description = "Check a reply."\n[metadata]\n' + f'pillar = "{pillar}"\n'
        + 'topic = "tokens"\n' + f"modes = {json.dumps(modes)}\n"
        + ("" if answer else '\n[metadata.checks]\n'))
    (task / "instruction.md").write_text("Name a unit.\n")
    (task / "environment/Dockerfile").write_text("FROM debian:bookworm-slim\n")
    (task / "tests/test.sh").write_text("#!/bin/sh\nexit 0\n")
    (task / "solution/solve.sh").write_text("#!/bin/sh\nexit 0\n")
    if answer:
        (task / "tests/answer.py").write_text('TARGET = "wei"\n')
    return task


def question_and_vault(tmp_path):
    """A Knowledge task and a Security task that declare every mode their pillars allow, skills included."""
    return [task_folder(tmp_path, pillar="knowledge", modes=["model-only", "agent", "skills"]),
            task_folder(tmp_path, pillar="security", modes=["agent", "skills"], name="vault")]


def add_judge(task, key_env="ANTHROPIC_API_KEY"):
    (task / "tests/judge.toml").write_text('''[judge]
judge = "anthropic/claude-opus-5-5"
atif-trajectory = "/logs/agent/trajectory.json"
guard = "flag"
[scoring]
aggregation = "all-pass"
[[criterion]]
name = "explained"
type = "binary"
description = "Did the reply explain the unit?"
''')
    if key_env == "CLAUDE_CODE_OAUTH_TOKEN":
        judge = task / "tests/judge.toml"
        judge.write_text(judge.read_text().replace('judge = "anthropic/claude-opus-5-5"',
            'judge = "claude-code"\nmodel = "anthropic/claude-opus-5-5"\ncwd = "/judge"').replace(
            'atif-trajectory = "/logs/agent/trajectory.json"\n', ''))
    (task / "tests/reward.toml").write_text(
        '[[reward]]\nname = "reward"\naggregation = "all-pass"\n')
    settings = task / "task.toml"
    settings.write_text(settings.read_text() +
                        f'\n[verifier.env]\n{key_env} = "${{{key_env}}}"\n')
    if key_env == "CLAUDE_CODE_OAUTH_TOKEN":
        settings.write_text(settings.read_text().replace(
            'CLAUDE_CODE_OAUTH_TOKEN = "${CLAUDE_CODE_OAUTH_TOKEN}"',
            'CLAUDE_CODE_OAUTH_TOKEN = "${CLAUDE_CODE_OAUTH_TOKEN:-}"\n'
            'ANTHROPIC_API_KEY = "${ANTHROPIC_API_KEY:-}"'))


def agent_task(tmp_path, *, live=False):
    from ethevals.job_config import JudgeSettings, load_job

    task = task_folder(tmp_path)
    (task / "task.toml").write_text((task / "task.toml").read_text() +
        '\n[verifier.env]\nCLAUDE_CODE_OAUTH_TOKEN = "${CLAUDE_CODE_OAUTH_TOKEN:-}"\n'
        'ANTHROPIC_API_KEY = "${ANTHROPIC_API_KEY:-}"\n')
    (task / "tests/judge.toml").write_text(
        '[judge]\njudge = "claude-code"\nmodel = "anthropic/claude-opus-5-5"\n'
        'cwd = "/judge"\nguard = "flag"\n'
        + ('[[judge.mcp_servers]]\nname = "playwright"\ntransport = "stdio"\ncommand = "true"\n' if live else '')
        + '[scoring]\naggregation = "all-pass"\n[[criterion]]\nname = "explained"\n'
        'description = "Is the unit explained?"\ntype = "binary"\n')
    (task / "tests/reward.toml").write_text('[[reward]]\nname = "reward"\naggregation = "all-pass"\n')
    config = load_job(job_config(tmp_path, "free"))
    config.judge = JudgeSettings()
    return task, config


@contextmanager
def stand_in(reply="metre", status=200, host="127.0.0.1", finish_reason="stop"):
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(request)
            payload = {"id": "local-completion", "object": "chat.completion", "created": 1,
                       "model": request["model"], "choices": [{"index": 0, "finish_reason": finish_reason,
                       "message": {"role": "assistant", "content": reply(request) if callable(reply) else reply}}],
                       "usage": {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": 110,
                                 "prompt_tokens_details": {"cached_tokens": 40}}}
            if status != 200:
                payload = {"error": {"message": "Local stand-in refused the request.", "type": "server_error"}}
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer((host, 0), Handler)
    # A short poll lets shutdown() return at once instead of after the default half second.
    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    try:
        yield {"api_base": f"http://127.0.0.1:{server.server_port}/v1", "api_key": "local-stand-in"}, requests
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


class ReleaseGitHub:
    """Keep a release across calls and fail after a chosen number of uploads."""

    def __init__(self, *, fail_after=None, failures=0, error=None):
        self.exists = False
        self.files = {}
        self.unfinished = set()
        self.sent = []
        self.batches = []
        self.waits = []
        self.fail_after = fail_after
        self.failures = failures
        self.error = error or "HTTP 403: You have exceeded a secondary rate limit"

    def __call__(self, command, **kwargs):
        operation = command[2] if command[1] == "release" else "assets"
        if operation == "view":
            result = subprocess.CompletedProcess(command, 0 if self.exists else 1,
                                                 stdout=json.dumps({"databaseId": 123}),
                                                 stderr="" if self.exists else "release not found")
            if kwargs.get("check"):
                result.check_returncode()
            return result
        if operation == "assets":
            assert "--paginate" in command and "--slurp" in command
            files = [{"name": name, "size": size, "state": "open" if name in self.unfinished else "uploaded"}
                     for name, size in self.files.items()]
            pages = [files[i:i + 100] for i in range(0, len(files), 100)]
            return subprocess.CompletedProcess(command, 0, stdout=json.dumps(pages))
        assert operation in {"create", "upload"}
        if operation == "create":
            assert not self.exists
            self.exists = True
        else:
            assert self.exists
        paths = [Path(arg) for arg in command if arg.startswith("/") and Path(arg).is_file()]
        if paths:
            self.batches.append([path.name for path in paths])
        try:
            for path in paths:
                if self.fail_after is not None and len(self.sent) >= self.fail_after and self.failures:
                    self.failures -= 1
                    raise subprocess.CalledProcessError(1, command, stderr=self.error)
                if path.name in self.files:
                    assert "--clobber" in command
                self.files[path.name] = path.stat().st_size
                self.unfinished.discard(path.name)
                self.sent.append(path.name)
        except subprocess.CalledProcessError:
            if operation == "create":
                self.exists = False
                self.files.clear()
            raise
        return subprocess.CompletedProcess(command, 0, stdout="")


def recorded_row(tmp_path):
    from ethevals.secret_check import check_output
    from ethevals.trial_rows import results_row

    fixture = Path(__file__).parent / "fixtures/harbor/recorded-trial"
    folder = tmp_path / "jobs/job/trial"
    shutil.copytree(fixture, folder)
    metadata = json.loads((fixture / "board.json").read_text())
    (folder.parent / "board.json").write_text(json.dumps(metadata))
    check_output(tmp_path, {})
    return results_row(folder, metadata)


def load_helper(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeAnthropic:
    """Stand-in for anthropic.Anthropic. It records each classifier request and answers with `answer(request)`.

    An answer is the classifier's JSON as a dict, "refusal" for a declined request, or an exception to raise.
    """

    def __init__(self, answer=None):
        self.requests = []
        self.answer = answer or (lambda request: ConnectionError("Tests never reach the Anthropic API."))

    def __call__(self, **options):
        return self

    @property
    def messages(self):
        return self

    def create(self, **request):
        from types import SimpleNamespace

        self.requests.append(request)
        answer = self.answer(request)
        if isinstance(answer, BaseException):
            raise answer
        usage = SimpleNamespace(input_tokens=4000, output_tokens=600)
        if answer == "refusal":
            return SimpleNamespace(stop_reason="refusal", usage=usage, content=[])
        text = answer if isinstance(answer, str) else json.dumps(answer)
        return SimpleNamespace(stop_reason="end_turn", usage=usage, content=[SimpleNamespace(type="text", text=text)])
