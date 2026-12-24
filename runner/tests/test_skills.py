import re

from ethevals.skills import SKILL_BUNDLE, load_skill_bundle
import pytest


def test_skill_bundle_captures_resources_and_ignores_root_notes(tmp_path, monkeypatch):
    skill = tmp_path / "skills/units"
    (skill / "references").mkdir(parents=True)
    instruction = b"---\nname: units\ndescription: Units.\n---\nRead references/unit.txt.\n"
    (skill / "SKILL.md").write_bytes(instruction)
    resource = skill / "references/unit.txt"
    resource.write_bytes(b"One metre.\n")
    monkeypatch.setattr("ethevals.skills.SKILL_BUNDLE", skill.parent)
    before = load_skill_bundle()
    assert before.files == {
        "/skills/units/SKILL.md": instruction,
        "/skills/units/references/unit.txt": b"One metre.\n",
    }
    (skill.parent / "README.md").write_text("Bundle notes.\n")
    assert load_skill_bundle() == before
    resource.write_bytes(b"Two metres.\n")
    after = load_skill_bundle()
    assert before.files["/skills/units/references/unit.txt"] == b"One metre.\n"
    assert after.files["/skills/units/references/unit.txt"] == b"Two metres.\n"
    assert before.hash != after.hash


def test_skill_bundle_requires_harbor_skill_folders(tmp_path, monkeypatch):
    skill = tmp_path / "skills/units"
    skill.mkdir(parents=True)
    (skill / "notes.md").write_text("A unit.\n")
    monkeypatch.setattr("ethevals.skills.SKILL_BUNDLE", skill.parent)
    with pytest.raises(ValueError, match="without SKILL.md"):
        load_skill_bundle()
    (skill / "SKILL.md").write_text("A unit.\n")
    assert load_skill_bundle().files == {
        "/skills/units/SKILL.md": b"A unit.\n", "/skills/units/notes.md": b"A unit.\n",
    }


def test_the_repo_skill_bundle_holds_the_skills_its_readme_lists():
    # A lost or extra folder changes every skills trial, and the README is where readers see what the bundle holds.
    listed = re.findall(r"^\| ([a-z0-9-]+) \| https://", (SKILL_BUNDLE / "README.md").read_text(), re.MULTILINE)
    assert listed
    assert {name.split("/")[2] for name in load_skill_bundle().files} == set(listed)
