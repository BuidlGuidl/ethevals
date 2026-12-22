"""Agent images hold no verifier or sidecar files that their user can read (ADR 0050)."""
import json
from pathlib import Path
import subprocess

import pytest

from ethevals.images.tag import image_tag

IMAGES = Path(__file__).resolve().parents[1] / "ethevals/images"
NAMES = ["forge_checks.py", "check_records.py", "target_checks.py", "verify-foundry.toml", "start_chain.py",
         "rpc_filter.py", "rpc_methods.json", "setup-foundry.toml", "ChainSetup.sol"]
PROBE = f'''import getpass, json, os, subprocess
names = {NAMES!r}
found = []
for root, folders, files in os.walk("/", onerror=lambda error: None):
    folders[:] = [name for name in folders if os.path.join(root, name) not in ("/proc", "/sys", "/dev")]
    found += [os.path.join(root, name) for name in files + folders
              if name in names or "rewardkit" in name.lower() or name in ("chain-setup", "private")]
readable = [path for path in found if os.access(path, os.R_OK)]
rewardkit = subprocess.run(["python3", "-c", "import rewardkit"], capture_output=True).returncode == 0
print(json.dumps({{"user": getpass.getuser(), "readable": readable, "rewardkit": rewardkit,
                  "opt": sorted(os.listdir("/opt")), "root": os.access("/root", os.R_OK)}}))
'''


@pytest.mark.docker
@pytest.mark.parametrize("name,dockerfile", [
    ("agent", "Agent.Dockerfile"), ("agent-foundry", "AgentFoundry.Dockerfile"), ("agent-shared", "AgentShared.Dockerfile")])
def test_the_agent_user_finds_no_verifier_or_sidecar_files(name, dockerfile):
    image = "ghcr.io/buidlguidl/" + image_tag(image=name)
    subprocess.run(["docker", "build", "-f", str(IMAGES / dockerfile), "-t", image, str(IMAGES)],
                   check=True, capture_output=True)
    result = subprocess.run(["docker", "run", "--rm", "--network", "none", image, "python3", "-c", PROBE],
                            capture_output=True, text=True, check=True)
    assert json.loads(result.stdout) == {"user": "dev", "readable": [], "rewardkit": False, "opt": [], "root": False}
