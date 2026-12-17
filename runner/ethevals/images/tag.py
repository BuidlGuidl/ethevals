"""Name stock images from their build inputs."""
import hashlib
from pathlib import Path

# Agent images hold no verifier or sidecar files; the shared one keeps its verifier under root-only /root/verifier.
BUILD_INPUTS = {
    "agent": ("Agent.Dockerfile",),
    "agent-foundry": ("AgentFoundry.Dockerfile",),
    "agent-shared": ("AgentShared.Dockerfile", "forge_checks.py", "check_records.py", "verify-foundry.toml"),
    "chain": ("Chain.Dockerfile", "rpc_filter.py", "rpc_methods.json", "ChainSetup.sol", "setup-foundry.toml",
              "start_chain.py"),
    "verifier": ("Verifier.Dockerfile", "target_checks.py", "forge_checks.py", "check_records.py", "verify-foundry.toml"),
}


def image_tag(directory=None, image="chain"):
    directory = directory or Path(__file__).parent
    digest = hashlib.sha256()
    for name in BUILD_INPUTS[image]:
        digest.update(name.encode() + b"\0" + (directory / name).read_bytes() + b"\0")
    return f"ethevals-{image}:inputs-" + digest.hexdigest()[:16]


if __name__ == "__main__":
    for image in BUILD_INPUTS:
        print(image + "=" + image_tag(image=image))
