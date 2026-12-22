"""Stamp saved rows from task folders with matching Harbor digests."""
from glob import escape
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

from harbor.publisher.packager import Packager

from .task_hashes import digest, task_hashes, task_slug


def matching_hashes(root: Path, slug: str, expected: str) -> dict:
    # Tasks sit at tasks/<slug>; older commits kept them under a pillar folder.
    patterns = [f"tasks/{escape(slug)}", f"tasks/*/{escape(slug)}"]

    def find(folder):
        for pattern in patterns:
            for task in folder.glob(pattern):
                if task.is_dir() and "sha256:" + Packager.compute_content_hash(task)[0] == expected:
                    return task_hashes(task)

    if hashes := find(root):
        return hashes
    commits = subprocess.check_output(
        ["git", "log", "--all", "--format=%H", "--", *(pattern + "/*" for pattern in patterns)], cwd=root, text=True).splitlines()
    for commit in commits:
        for pattern in patterns:
            # git archive fails when its path matches nothing in the commit.
            packed = subprocess.run(["git", "archive", commit, pattern + "/*"], cwd=root, capture_output=True)
            if packed.returncode:
                continue
            with tempfile.TemporaryDirectory(prefix="ethevals-stamp-") as directory:
                with tarfile.open(fileobj=io.BytesIO(packed.stdout)) as archive:
                    archive.extractall(directory, filter="data")
                if hashes := find(Path(directory)):
                    return hashes
    raise ValueError(f"Cannot find task files for {slug} at {expected}; no rows changed")


def stamp_rows(rows: list[dict], root: Path) -> list[dict]:
    cache = {}
    stamped = []
    for row in rows:
        if all(row.get(key) for key in ("instruction_hash", "environment_hash", "checks_hash")):
            stamped.append(row)
            continue
        key = (task_slug(row["task_id"]), row["task_hash"])
        if key not in cache:
            cache[key] = matching_hashes(root, *key)
        hashes = cache[key]
        inputs = {**hashes["checks_inputs"], "@judge": row.get("judge")}
        stamped.append({**row, **hashes, "checks_inputs": inputs, "checks_hash": digest(inputs), "schema_version": 8})
    return stamped


def stamp_file(path: Path, root: Path) -> int:
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    stamped = stamp_rows(rows, root)
    from .trial_rows import write_rows
    write_rows(path, stamped)
    return len(stamped)
