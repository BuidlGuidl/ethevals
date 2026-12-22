"""Fetch published work without model credentials."""
import json
from fnmatch import fnmatch
from datetime import datetime
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from threading import Lock
from urllib.error import HTTPError
from urllib.request import urlopen

from .checks import read_details
from .task_hashes import canonical_mode, current_names, digest, task_slug

_downloads = Lock()


class SavedWorkGone(ValueError):
    """The saved work has no address or its source confirms its removal."""


# Errors a saved-work fetch can raise. Only a confirmed removal is final; any other one may pass on a later run.
FETCH_ERRORS = (OSError, ValueError, KeyError, tarfile.TarError, subprocess.SubprocessError)


def is_gone(error: BaseException) -> bool:
    """Whether a fetch error confirms the saved work is gone, rather than unreachable for now."""
    return isinstance(error, SavedWorkGone) or isinstance(error, HTTPError) and error.code in {404, 410}


def download_ci(repo: str, run_id: str, pattern: str, destination: Path) -> None:
    try:
        subprocess.run(["gh", "run", "download", run_id, "--repo", repo, "--pattern", pattern,
                        "--dir", str(destination)], check=True, capture_output=True)
    except subprocess.CalledProcessError:
        listing = subprocess.check_output(["gh", "api", f"repos/{repo}/actions/runs/{run_id}/artifacts",
                                           "--paginate", "--jq", '.artifacts[] | [.name, .expired] | @tsv'], text=True)
        matches = [line.split("\t") for line in listing.splitlines() if fnmatch(line.split("\t")[0], pattern)]
        # GitHub drops an old run's artifacts from the listing, so an empty listing means the same as expired.
        if not matches:
            raise SavedWorkGone(f"No CI artifacts match {pattern}") from None
        if matches and all(expired == "true" for _, expired in matches):
            raise SavedWorkGone(f"CI artifacts matching {pattern} expired") from None
        raise


def asset(url: str, cache: Path) -> Path:
    target = cache / (digest(url).removeprefix("sha256:") + (".json" if url.endswith(".json") else ".tar.gz"))
    if not target.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with urlopen(url, timeout=45) as response:
            data = response.read()
        temporary = target.with_suffix(".tmp")
        temporary.write_bytes(data)
        try:
            # A cut-off download must not stay in the cache, or every later plan defers on it.
            if url.endswith(".json"):
                json.loads(data)
            else:
                with tarfile.open(temporary) as archive:
                    archive.getmembers()
        except (ValueError, tarfile.TarError):
            temporary.unlink()
            raise ValueError(f"The download from {url} is unreadable") from None
        temporary.replace(target)
    return target


def unpack(source: Path, destination: Path) -> Path:
    if not destination.exists():
        destination.mkdir(parents=True)
        try:
            with tarfile.open(source) as archive:
                archive.extractall(destination, filter="data")
        except BaseException:
            shutil.rmtree(destination)
            raise
    return destination


def trajectory_url(row: dict) -> str | None:
    url = row.get("trajectory_download_url") or row.get("trajectory_url") or ""
    if url.startswith("https://hub.harborframework.com/"):
        verifier = row.get("verifier_url") or ""
        return verifier.replace("/verifier-", "/trajectory-").replace(".tar.gz", ".json") if "/verifier-" in verifier else None
    return url if url.startswith(("https://", "http://")) else None


def ci_trial(row: dict, cache: Path) -> Path:
    """Recover older contract trials from the CI artifact while it exists."""
    match = re.fullmatch(r"https://github.com/([^/]+/[^/]+)/releases/download/results-([0-9]+)/.*", row.get("verifier_url") or "")
    if not match:
        raise SavedWorkGone("No saved work is published")

    def matches(item):
        item, saved = current_names(item), current_names(row)
        return task_slug(item["task_id"]) == task_slug(saved["task_id"]) and all(
            item.get(key) == saved.get(key) for key in ("task_hash", "harness", "model", "effort", "mode", "trial", "retry"))

    repo, run_id = match.groups()
    root = cache / f"ci-{run_id}"
    # Rows from one run share its plan and artifact cache.
    with _downloads:
        plan = root / "plan"
        if not list(plan.rglob("trials.json")):
            download_ci(repo, run_id, f"trial-plan-{run_id}-*", plan)
        files = sorted(plan.rglob("trials.json"))
        if not files:
            raise ValueError("The saved CI plan is unavailable")
        indices = sorted({index for file in files for index, batch in enumerate(json.loads(file.read_text()))
                          if any(matches(item) for item in batch["missing"])})
        failures = []
        for index in indices:
            folder = root / str(index)
            if not folder.exists():
                try:
                    download_ci(repo, run_id, f"trial-run-{run_id}-*-{index}", folder)
                except (SavedWorkGone, subprocess.SubprocessError) as error:
                    failures.append(error)
                    continue
            for board in folder.rglob("board.json"):
                metadata = json.loads(board.read_text())
                if matches(metadata):
                    for result in board.parent.glob("*/result.json"):
                        record = json.loads(result.read_text())
                        url = row.get("trajectory_url") or ""
                        source_id = url.rsplit("/trials/", 1)[-1].rstrip("/") if url.startswith("https://hub.harborframework.com/jobs/") else None
                        if source_id and str(record["id"]) != source_id:
                            continue
                        if row.get("completed_at") and (not record.get("finished_at") or
                                datetime.fromisoformat(record["finished_at"]) != datetime.fromisoformat(row["completed_at"])):
                            continue
                        if (result.parent / "artifacts/manifest.json").is_file():
                            return result.parent
        if failures:
            if len(failures) == len(indices) and all(isinstance(error, SavedWorkGone) for error in failures):
                raise SavedWorkGone("The saved CI trial artifacts expired")
            raise ValueError(f"The saved CI trial search could not finish: {failures[0]}")
    raise ValueError("The saved contract files are unavailable")


def fetch_work(row: dict, kind: str, cache: Path) -> dict:
    key = digest([row.get("trajectory_url"), row.get("verifier_url"), row.get("task_hash"),
                  row.get("model"), canonical_mode(row.get("mode")), row.get("trial"), row.get("retry")]).removeprefix("sha256:")
    directory = cache / key
    directory.mkdir(parents=True, exist_ok=True)
    if kind in {"contract", "workspace"}:
        local = Path(row["verifier_files"]).parent if row.get("verifier_files") else None
        if local and (local / "artifacts/manifest.json").is_file():
            target = directory / "trial"
            if not target.exists():
                shutil.copytree(local, target)
        elif row.get("artifacts_url"):
            target = unpack(asset(row["artifacts_url"], cache), directory / "trial")
        else:
            target = ci_trial(row, cache)
        if kind == "workspace":
            entries = json.loads((target / "artifacts/manifest.json").read_text())
            entries = [entry for entry in entries if entry["source"].rstrip("/") == "/workspace"
                       and entry.get("service") in {None, "main"}]
            if len(entries) != 1 or entries[0]["status"] != "ok" or not (target / entries[0]["destination"]).is_dir():
                raise SavedWorkGone("The saved workspace is unavailable")
            if not (target / "verifier").is_dir() and row.get("verifier_url"):
                # The saved verifier output is only context here: a removed archive counts as no archive.
                try:
                    unpack(asset(row["verifier_url"], cache), target / "verifier")
                except FETCH_ERRORS as error:
                    if not is_gone(error):
                        raise
        return {"trial": str(target.resolve())}
    local = Path(row["trajectory_file"]) if row.get("trajectory_file") else None
    if not local or not local.is_file():
        url = trajectory_url(row)
        if not url:
            raise SavedWorkGone("The saved trajectory is unavailable")
        local = asset(url, cache)
    json.loads(local.read_text())["steps"]
    target = directory / "trajectory.json"
    if local.resolve() != target.resolve():
        shutil.copyfile(local, target)
    work = {"trajectory": str(target.resolve())}
    errored = row.get("status") == "error"
    if kind in {"judge", "evidence", "recheck"} or row.get("judge"):
        # A concepts regrade of an errored row runs every check again from the trajectory, so the saved
        # verifier output is optional context there.
        optional = errored and kind == "concepts"
        verifier = Path(row["verifier_files"]) if row.get("verifier_files") else None
        if not verifier or not verifier.is_dir():
            verifier = None
            if row.get("verifier_url"):
                try:
                    verifier = unpack(asset(row["verifier_url"], cache), directory / "verifier")
                except FETCH_ERRORS as error:
                    if not (optional and is_gone(error)):
                        raise
            if verifier is None and not optional:
                raise SavedWorkGone("The saved judge input is unavailable")
        if verifier is not None:
            check_saved_verifier(verifier, kind, row)
            target = directory / "verifier"
            if verifier.resolve() != target.resolve():
                shutil.copytree(verifier, target, dirs_exist_ok=True)
            work["verifier"] = str(target.resolve())
    return work


def check_saved_verifier(verifier: Path, kind: str, row: dict) -> None:
    """Raise SavedWorkGone when the saved verifier output cannot serve this regrade route."""
    errored = row.get("status") == "error"
    manifest = verifier / "judge-inputs.json"
    if kind == "evidence":
        if errored and not (verifier / "checks.json").is_file():
            raise SavedWorkGone("The saved verifier output lacks checks.json")
        if errored and row.get("judge") and not manifest.is_file():
            raise SavedWorkGone("The saved verifier output lacks judge-inputs.json")
    # A judge asked again on saved output reads the judge-inputs copy, so every file it names must be there.
    if kind in {"evidence", "judge"} and manifest.is_file():
        try:
            names = list(json.loads(manifest.read_text()))
        except ValueError as error:
            raise SavedWorkGone(f"The saved judge-inputs.json is unreadable: {error}") from None
        missing = sorted(name for name in names if not (verifier / "judge-inputs" / name).is_file())
        if missing:
            raise SavedWorkGone("The saved judge inputs lack " + ", ".join(missing))
    if kind == "evidence" and errored:
        return
    if errored and kind == "concepts":
        return
    try:
        read_details(verifier)
    except ValueError as error:
        # An errored trial may have stopped before RewardKit wrote its details; the row needs another route.
        if errored:
            raise SavedWorkGone(f"The saved verifier output lacks usable reward details: {error}") from None
        raise
