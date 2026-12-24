"""Read installed skills and hash their captured bytes."""
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple

from harbor.skills import resolve_skills

from .files import content_hash, manifest

PACK = Path(__file__).resolve().parents[2] / "skills"
PREFIX = "/skills/"


class SkillsPack(NamedTuple):
    files: dict[str, bytes]
    hash: str

    def write_to(self, directory: Path) -> None:
        """Write the captured skill folders into a directory."""
        for name, data in self.files.items():
            path = directory / name.removeprefix(PREFIX)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)


def pack_skills() -> SkillsPack:
    files = {PREFIX + name: data for name, data in manifest(PACK).items() if "/" in name}
    pack = SkillsPack(files, content_hash(files))
    with TemporaryDirectory() as directory:
        root = Path(directory)
        pack.write_to(root)
        try:
            resolve_skills([root])
        except (OSError, ValueError) as error:
            raise ValueError(f"{PACK}: {str(error).replace(str(root), str(PACK))}") from error
    return pack
