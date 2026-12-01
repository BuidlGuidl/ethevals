from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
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


def cli(*args):
    environment = {key: value for key, value in os.environ.items() if key not in HIDDEN}
    return subprocess.run([sys.executable, *map(str, args)], cwd=ROOT, env=environment,
                          capture_output=True, text=True, timeout=60)


def in_process(*args):
    """Run the command line cli(*args) would run, in this process: `-m ethevals.cli ...` or `scripts/ci.py ...`.

    Same working directory and hidden keys as cli(), and the same exit status a fresh interpreter reports.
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
        os.chdir(ROOT)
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
        spec = importlib.util.spec_from_file_location("ci_script", ROOT / "scripts/ci.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        sys.modules["ci_script"] = module
    return sys.modules["ci_script"]
