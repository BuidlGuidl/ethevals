"""Read the skill bundle and hash its captured bytes."""
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple

from harbor.skills import resolve_skills

from .files import content_hash, manifest

SKILL_BUNDLE = Path(__file__).resolve().parents[1] / "skills" / "ethskills"
PREFIX = "/skills/"


class SkillBundle(NamedTuple):
    files: dict[str, bytes]
    hash: str

    def write_to(self, directory: Path) -> None:
        """Write the captured skill folders into a directory."""
        for name, data in self.files.items():
            path = directory / name.removeprefix(PREFIX)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)


def load_skill_bundle() -> SkillBundle:
    files = {PREFIX + name: data for name, data in manifest(SKILL_BUNDLE).items() if "/" in name}
    bundle = SkillBundle(files, content_hash(files))
    with TemporaryDirectory() as directory:
        root = Path(directory)
        bundle.write_to(root)
        try:
            resolve_skills([root])
        except (OSError, ValueError) as error:
            raise ValueError(f"{SKILL_BUNDLE}: {str(error).replace(str(root), str(SKILL_BUNDLE))}") from error
    return bundle
