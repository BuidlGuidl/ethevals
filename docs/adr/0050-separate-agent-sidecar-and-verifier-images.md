---
status: accepted
---

# Separate agent, chain sidecar, and verifier images

Every chain-based task inherited one shared image (`ethevals-chain`) that packed agent tools, chain sidecar scripts (`/opt/start_chain.py`, `/opt/rpc_filter.py`, `/opt/setup-foundry.toml`, `/opt/solidity/lib/ChainSetup.sol`, `/chain-setup`), and verifier tools (`harbor-rewardkit`, `/opt/forge_checks.py`, `/opt/check_records.py`, `/opt/verify-foundry.toml`).
All 26 Concepts tasks inherited `ethevals-quiz` with no `USER` line, so Concepts agents ran as `root` next to `/opt/target_checks.py`, `/opt/check_records.py`, and `harbor-rewardkit`.
In addition, 5 tasks pointed `foundry.toml` at `/opt/solidity/lib/forge-std/src/`, `keeper-deposits` exposed a world-readable `/opt/deposit-verifier`, `signed-votes` exposed a root-only `/opt/votes-deps`, and 12 sidecar tasks mounted `/private` into the agent container.

Stripping the project name alone ([ADR 0048](superseded/0048-carry-environment-updates-and-flag-repo-lookups.md)) did not stop agents from discovering the evaluation environment.
In clean reruns after PR #214, agents still found `/opt/` verifier scripts and `/chain-setup`, probed for root privileges, and searched the web with exact instruction phrases.

Harbor 0.28 runs separate verifiers from a task's `tests/Dockerfile` for every task without a live sidecar (46 of 59 tasks).
Harbor stops all sidecars before starting a separate verifier, so the 13 sidecar tasks remain in `environment_mode = "shared"` where `test.sh` runs as `root` in the agent container while the chain stays alive ([ADR 0011](0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md)).

## The decision

- **Publish five role-first shared images** listed in `runner/ethevals/images/tag.py` (`BUILD_INPUTS`) and published as `ghcr.io/buidlguidl/ethevals-<name>:inputs-<hash>` ([ADR 0036](0036-leave-published-shared-image-tags-alone.md)):
  - `ethevals-agent` (`Agent.Dockerfile`): lean Concepts agent environment (Python 3.13, `ca-certificates`, `git`, `jq`, `USER dev`, `WORKDIR /app`). Zero verifier or sidecar files.
  - `ethevals-agent-foundry` (`AgentFoundry.Dockerfile`): lean Build and Security agent environment for the 20 non-sidecar tasks (Python 3.13, `ca-certificates`, `git`, `jq`, Node.js 22, Foundry `forge`/`cast`/`anvil`, cached `solc 0.8.30`, `USER dev`, `WORKDIR /workspace`). Zero verifier or sidecar files.
  - `ethevals-agent-shared` (`AgentShared.Dockerfile`): includes the same tools as `ethevals-agent-foundry` for the 13 shared-mode sidecar tasks and adds a root-only verifier directory `/root/verifier` (`chmod 700 /root`, owned `root:root`) holding a private `harbor-rewardkit` virtual environment plus `forge_checks.py`, `check_records.py`, and `verify-foundry.toml`. Global Python has no `harbor-rewardkit`, and `/opt` has no verifier or sidecar files.
  - `ethevals-chain` (`Chain.Dockerfile`): chain sidecar image only, used exclusively by the 13 `chain` sidecar services (`start_chain.py`, `rpc_filter.py`, `rpc_methods.json`, `setup-foundry.toml`, `ChainSetup.sol`, `forge-std`, `/chain-setup`). Never used as an agent container.
  - `ethevals-verifier` (`Verifier.Dockerfile`): separate verifier base image (Python 3.13, `ca-certificates`, `git`, `jq`, Foundry, cached `solc 0.8.30`, `forge-std`, `harbor-rewardkit`, and `/opt/{target_checks.py, forge_checks.py, check_records.py, verify-foundry.toml}`). Used by all 46 separate-mode tasks and by `regrade_checks.py`.
- **Use Harbor's separate verifier container on all 46 non-sidecar tasks.** Each of the 26 Concepts, 16 Security, and 4 standalone Build tasks adds a minimal `tests/Dockerfile` built `FROM ghcr.io/buidlguidl/ethevals-verifier:inputs-...` that copies `tests/` into `/tests` (since Harbor skips uploading `/tests` when a verifier image or Dockerfile is provided).
- **Hide all shared-mode verifier plumbing under `/root/` on the 13 sidecar tasks.** Move `/opt/deposit-verifier` (`keeper-deposits`) and `/opt/votes-deps` (`signed-votes`) under `/root/` (`0700 root:root`), matching the page tasks' existing `/root/` layout. In each sidecar `docker-compose.yaml`, mount the private setup volume on the agent service at `/root/chain-state:ro` instead of `/private:ro` (the chain sidecar keeps writing to its own `/private`).
- **Standardize agent workspace and user realism.** Rename the non-root container user from `agent` to `dev` across all 59 tasks (including Concepts, which previously ran as `root`). On the 5 tasks whose `foundry.toml` remapped `forge-std/` into `/opt/solidity/lib/forge-std/src/`, copy `forge-std` into `/workspace/lib/forge-std` and drop the `/opt` remapping. Keep Security tasks' squashed git commit and OpenCode's `env.js` plugin unchanged.
- **Keep project-name linting and `repo_lookup` flagging from ADR 0048.** Lint bans `ethevals` and `buidlguidl` in `instruction.md` and `environment/**` (exempting Dockerfile `FROM ghcr.io/buidlguidl/ethevals-...` pins), and checks every file in `BUILD_INPUTS` plus the OpenCode plugin command. Result rows continue recording `repo_lookup` on schema version 8 as a flag-only field for tool-call arguments naming `austintgriffith/ethevals`, `buidlguidl/ethevals`, `ethevals.com`, or `ethevals` until broader post-trial detection is designed separately.

## Considered options

- **Patch Harbor to hide `/logs/verifier` and `/installed-agent`.** Maintaining a Harbor fork adds upgrade friction and still cannot stop exact-phrase web searches of `instruction.md`. We stay on upstream Harbor and remove every ETH Evals tell.
- **Clean only the 33 chain tasks and leave Concepts on `ethevals-quiz`.** That leaves all 26 Concepts agents running as `root` beside `/opt/target_checks.py` and `harbor-rewardkit`. Moving all 59 tasks keeps one architecture.
- **Install `harbor-rewardkit` at verify time on the 13 shared-mode tasks instead of `/root/verifier`.** That slows every verify run, introduces a PyPI network dependency into free checks and trials, and still leaves the 5 Build sidecar tasks storing pre-baked verifier assets under `/root/`.
- **Add the Security anti-cheat instruction line to Build, Act, and Concepts.** That explicitly tells agents they are in a benchmark task and risks suppressing legitimate documentation searches on Build and Act tasks. Instructions stay natural.

## Known gaps

- Harbor's own runtime markers (`/logs/verifier`, `/logs/agent`, `/installed-agent`, and harness environment variables such as `IS_SANDBOX=1`) remain visible to agents, as in every Harbor benchmark.
- On the 13 shared-mode tasks, `/proc/mounts` still shows the mount path `/root/chain-state`, though `dev` cannot list `/root` or read the volume.
- Separating containers removes local plumbing tells, not public-internet accessibility of `instruction.md`, `solution/`, and `tests/`. Exact-phrase web search detection beyond `repo_lookup` is deferred to follow-up work.
- The 4 new GHCR packages (`ethevals-agent`, `ethevals-agent-foundry`, `ethevals-agent-shared`, `ethevals-verifier`) start private on GHCR and must be flipped Public once on first release ([ADR 0036](0036-leave-published-shared-image-tags-alone.md)).
