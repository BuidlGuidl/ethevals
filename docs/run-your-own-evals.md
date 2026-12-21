# Run your own evals

Run ETH Evals with your Claude Code or Codex subscription, an OpenRouter key, a local or remote OpenAI-compatible `/v1` server, or another Harbor harness — preview scores locally, and optionally submit results to the public board.

## How ETH Evals is put together (our presets)

ETH Evals runs each task through Harbor and checks the work after the agent or bare model stops. Four pieces define a run:

| Piece | Board preset (`runner/ethevals/job.yaml`) | Swap via flags or `--config` | Needs code edits |
| --- | --- | --- | --- |
| **Agent & model** | Claude Code (sub), Codex (sub), OpenCode (OpenRouter), `VanillaAgent` | Pick any preset (`--agents`), point OpenCode + `VanillaAgent` at any `/v1` server (`--config`), or use any built-in Harbor harness | Wrapping a harness (key blanking, custom install) or writing a custom `BaseAgent` |
| **Modes** | **Model only** (`vanilla`: host, 1 plain API call) + **Internet** (`internet`: Docker container with shell, web, sidecars) | Pick `--modes internet`, `--modes vanilla`, or both | Adding a new mode |
| **Tasks & forks** | All tasks in `tasks/` (fork tasks require `MAINNET_RPC_URL`) | Pass `--tasks` for any subset; unset `MAINNET_RPC_URL` auto-defers fork tasks | Adding or editing tasks (`docs/add-a-task.md`) |
| **Judge & verifier** | Code checks + Claude Code on Opus 5.5 (`CLAUDE_CODE_OAUTH_TOKEN` sub, or `ANTHROPIC_API_KEY`) + optional Haiku refusal classifier | Switch judge billing (`plan` ↔ `api_key`), change Claude model/effort, or run code-checked tasks only | Swapping the judge away from Claude Code (e.g. to Codex) |

Key rules before you start:

- **Public board eligibility:** Only runs using the board's default judge preset (Claude Code on Opus 5.5 at high effort), full task coverage (with `MAINNET_RPC_URL`), and a board harness (`claude-code`, `codex`, or `opencode` + `VanillaAgent`) can be submitted to `ethevals.com`. Custom judges, task subsets, or other harnesses work for local evaluation, but are not eligible for the public board.
- **Local Docker networking:** `VanillaAgent` runs on your host (`http://localhost:<port>/v1`). OpenCode runs inside Docker, where `localhost` is the container itself — use `http://host.docker.internal:<port>/v1` on macOS/Windows Docker Desktop, or bind the local server to `0.0.0.0` (for example `OLLAMA_HOST=0.0.0.0`) and use the Docker bridge IP (typically `172.17.0.1`) on Linux.
- **Spending & secrets:** `ethevals plan` starts no containers and prints `missing`, `deferred`, and the `worst_case_usd` admission reserve. That reserve is a pre-flight gate, not a runtime spending cap enforced by OpenCode or `VanillaAgent` — confirm explicit spending intent before any paid agent, judge, or classifier call. Unset `ANTHROPIC_API_KEY` during zero-spend free runs (otherwise failed trials call the paid refusal classifier). Pass real API keys via `env:` (and `{env:VAR}` in `opencode_config`), never as literal strings in YAML.
- **Always run through `ethevals` with isolated `--rows`:** Using `ethevals run` (not raw `harbor run`) writes `board.json`, task hashes, and `publication-check.json` secret receipts. Passing `--rows` inside your `--output` folder keeps your output separate from `results/rows.jsonl` (so publishing never duplicates existing board rows) and skips trials already saved if you re-run the same command.

---

## 1. Install and pick your path

Install Git, Python 3.13, `uv`, and Docker with Compose (allocate at least 7 GiB of RAM to Docker for chain sidecars). Install Node.js 22+ and `pnpm 9.14.2` for Step 3's board preview, and `gh` (logged in) for PR submission.

```sh
git clone https://github.com/BuidlGuidl/ethevals.git
cd ethevals
uv sync --frozen
```

Export the shared environment variables your run needs:

```sh
export CLAUDE_CODE_OAUTH_TOKEN="..."   # Claude subscription for judged tasks (required for judged tasks unless judge uses ANTHROPIC_API_KEY)
export MAINNET_RPC_URL="..."           # Mainnet archive RPC for fork tasks (unset defers fork tasks; required for public board PRs)
export EXA_API_KEY="..."               # Optional: OpenCode web search
```

*(No Claude subscription or `ANTHROPIC_API_KEY`? You can still run code-checked tasks via `--tasks`, though partial runs cannot be submitted to the public board.)*

Now pick one of the three paths below:

### Path A — Use your Claude Code or Codex subscription (or OpenRouter)

No custom YAML file is needed — `runner/ethevals/job.yaml` already defines the board's agents (`claude-code-*`, `codex-*`, `opencode-*`, `vanilla-*`):

- **Claude Code subscription:** `CLAUDE_CODE_OAUTH_TOKEN` is already exported above. Pick an agent key such as `claude-code-opus-5.5` or `claude-code-fable-5.2`.
- **Codex subscription:** run `codex login` (writes `~/.codex/auth.json`; tokens expire after ~10 days and the runner requires at least 4 hours remaining). Pick an agent key such as `codex-gpt-6.3-astra`.
- **OpenRouter via OpenCode:** `export OPENROUTER_API_KEY="..."` and pick an agent key such as `opencode-muse-glimmer-1.5` or `vanilla-muse-glimmer-1.5`.

In Step 2, omit `--config local-model.yaml` and pass `--agents <agent-key>` instead.

**Done when:** `uv run ethevals plan --agents claude-code-opus-5.5 --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay --modes internet --n-attempts 1 --rows results/local-smoke/rows.jsonl --output results/local-smoke` exits 0 with valid JSON (substituting your chosen agent key).

### Path B — Run a local server or remote custom `/v1` model

Start your local `/v1` server (for example Ollama `:11434`, LM Studio `:1234`, `llama-server` `:8080`, or vLLM `:8000`) — or skip starting a local server for a remote `/v1` API — and verify `curl -sf http://localhost:<port>/v1/models` (or your remote `/v1/models` with auth) lists your target model ID. For a zero-spend local run, unset `ANTHROPIC_API_KEY`.

Save `local-model.yaml` in the repo root (keep it untracked). Check `runner/ethevals/job.yaml` if `harbor_version`, the `opencode` version, or `judge` changed on `main`. Keep the `openai/` prefix on `models.<key>.name` (both LiteLLM and OpenCode strip it before calling your `/v1` server), and keep `tool_call: true`, `reasoning`, `limit`, `OPENCODE_ENABLE_EXA: "true"`, and `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX: '+131072'` explicit so OpenCode never falls back to stale `models.dev` metadata or disables `websearch`.

Replace `my-model`, port `11434`, and `limit.context` / `limit.output` with your server's values:

```yaml
harbor_version: 0.28.0
n_attempts: 2
retry:
  max_retries: 1
record: true
judge:
  program: claude-code
  model: anthropic/claude-opus-5-5
  effort: high
  paid_by: plan # For API billing, change to api_key and key_env: ANTHROPIC_API_KEY.
  cost_limit_usd: 2.0
  key_env: CLAUDE_CODE_OAUTH_TOKEN
modes: [vanilla, internet]
models:
  my-model:
    name: openai/my-model
    effort: null # Set low, medium, or high only if the endpoint accepts reasoning_effort.
agents:
  vanilla-my-model:
    name: ethevals.vanilla:VanillaAgent
    version: 0.1.0
    model: my-model
    modes: [vanilla]
    paid_by: free
    cost_limit_usd: 0.0
    kwargs:
      completion:
        api_base: http://localhost:11434/v1
        api_key: local
  opencode-my-model:
    name: opencode
    import_path: ethevals.opencode:OpenCode
    version: 1.18.33
    model: my-model
    modes: [internet]
    paid_by: free
    cost_limit_usd: 0.0
    kwargs:
      opencode_config:
        provider:
          openai:
            npm: "@ai-sdk/openai-compatible"
            options:
              baseURL: http://host.docker.internal:11434/v1
              apiKey: local
            models:
              my-model:
                name: my-model
                tool_call: true
                reasoning: true # Set false if the model does not emit reasoning traces.
                limit:
                  context: 131072
                  output: 32768
    env:
      EXA_API_KEY: '${EXA_API_KEY:-}'
      OPENCODE_ENABLE_EXA: "true"
      OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX: '+131072'
```

<details>
<summary>Using a remote custom OpenAI-compatible <code>/v1</code> endpoint</summary>

1. Export your endpoint key as `OPENAI_API_KEY` (or a custom var like `CUSTOM_API_KEY` for OpenCode; `VanillaAgent` reads `OPENAI_API_KEY` from the host environment via LiteLLM).
2. Replace `api_base` and `baseURL` with the remote `https://.../v1` URL.
3. On `vanilla-my-model`, remove `api_key: local` from `kwargs.completion` and add `env: { OPENAI_API_KEY: '${OPENAI_API_KEY:-}' }`.
4. On `opencode-my-model`, set `apiKey: "{env:OPENAI_API_KEY}"` under `opencode_config.provider.openai.options` and add `OPENAI_API_KEY: '${OPENAI_API_KEY:-}'` under `env:`.
5. If billed per token, set `paid_by: api_key` and explicit `cost_limit_usd` values (for example `2.0` for Model only and `20.0` for Internet).

</details>

**Done when:** `uv run ethevals plan --config local-model.yaml --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay --modes internet vanilla --rows results/local-smoke/rows.jsonl --output results/local-smoke` exits 0 with valid JSON.

### Path C — Use another Harbor harness

Harbor supports built-in harnesses such as `gemini-cli`, `aider`, `goose`, `pi`, `cursor-cli`, and `openhands` directly via YAML (no runner edits required; *(local evaluation only — the public board currently showcases Claude Code, Codex, and OpenCode)*). See [Section 4](#4-customizing-harnesses-judge-and-runner-code-agent-pointers) to wire one into `local-model.yaml`, then continue at Step 2.

---

## 2. Smoke-test one task, then run every task

### Smoke-test one non-judged task

Verify networking, credentials, and Docker on one fast, code-checked task first.

For **Path B / C** (`local-model.yaml`):

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay \
  --modes internet vanilla \
  --n-attempts 1 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

Confirm spend with the user if any paid call will run, then execute:

```sh
uv run ethevals run \
  --config local-model.yaml \
  --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay \
  --modes internet vanilla \
  --n-attempts 1 \
  --budget <BUDGET> \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

For **Path A** (subscription / `job.yaml`), drop `--config local-model.yaml` and pass `--agents`:

```sh
uv run ethevals run \
  --agents claude-code-opus-5.5 \
  --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay \
  --modes internet \
  --n-attempts 1 \
  --budget 0 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

Set `<BUDGET>` to `0` when `worst_case_usd` is `0`, or at least `worst_case_usd`.

**Done when:** `results/local-smoke/rows.jsonl` has one checked row per selected mode (`status` of `passed` or `failed`, zero `error` rows). *(To also verify tool calling on a brand-new `/v1` model, repeat the smoke test on one code-checked Build task such as `tasks/build/token-governor` in `--modes internet` and check `trajectory.json` for at least one tool call.)*

### Plan and run every task

Plan first (use `--agents <agent-key>` without `--config` for Path A, or `--config local-model.yaml` for Path B / C):

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --modes internet vanilla \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Inspect `deferred` (missing host variables such as `MAINNET_RPC_URL`), `missing` (trial count), and `worst_case_usd`. Confirm explicit spending intent with the user before any paid call, then run:

```sh
uv run ethevals run \
  --config local-model.yaml \
  --modes internet vanilla \
  --budget <BUDGET> \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Browse raw Harbor jobs anytime with `uv run harbor view results/<run-name>/jobs`.

**Done when:** re-running the `plan` command above prints `"missing": []` and `"deferred": []` (or only intentionally skipped fork tasks when `MAINNET_RPC_URL` is unset).

---

## 3. Preview locally and optionally submit results

### Preview on the local board

The static board renders only models declared under `models:` in `runner/ethevals/job.yaml`.

1. If your model is not already in `runner/ethevals/job.yaml`, temporarily add it under `models:` **only** (leave `agents:` unchanged so CI never tries to schedule your endpoint).
2. Start the site in a subshell pointing at your local rows file (path is relative to `site/`):

```sh
(cd site && pnpm install --frozen-lockfile && ETHEVALS_ROWS=../results/<run-name>/rows.jsonl pnpm dev)
```

*(To compare side-by-side with the public board, combine `results/rows.jsonl` and `results/<run-name>/rows.jsonl` into a temporary file and point `ETHEVALS_ROWS` at it.)*

**Done when:** `http://localhost:3000` loads with your model in the leaderboard and opening a score displays its trial details and local trajectory.

### Submit results to the public board (optional)

*(Eligible only for runs using the board's default Opus 5.5 Claude Code judge, full task coverage with `MAINNET_RPC_URL`, and a board harness. Keep `results/<run-name>/` and `local-model.yaml` out of git.)*

<details>
<summary>Option A: Self-serve PR via GitHub Releases on your fork</summary>

1. Optional Harbor Hub upload: add a `hub:` block (`org` and `key_env: HARBOR_API_KEY`) to `local-model.yaml`, export `HARBOR_API_KEY`, and run:
   ```sh
   export HARBOR_API_KEY="..."
   uv run ethevals upload-hub --config local-model.yaml --output results/<run-name>
   ```
2. Publish trajectories, verifier archives, and saved artifacts to a release on your fork (`--commit` must exist on `YOUR_GITHUB_USER/ethevals`):
   ```sh
   uv run ethevals publish-logs \
     --output results/<run-name> \
     --repo YOUR_GITHUB_USER/ethevals \
     --run-id <run-name> \
     --commit "$(git rev-parse origin/main)" \
     --publish
   ```
3. On a branch from `main`:
   - Append your published rows (safe because Step 2 isolated `--rows` to `results/<run-name>/rows.jsonl`):
     ```sh
     cat results/<run-name>/published/results-<run-name>.jsonl >> results/rows.jsonl
     ```
   - Keep your model under `models:` **only** in `runner/ethevals/job.yaml` (leaving `agents:` unchanged).
   - Add the display label in `site/src/labels.ts` and a matching test row in `site/tests/board.test.ts`.
   - Verify the site builds cleanly:
     ```sh
     (cd site && pnpm install --frozen-lockfile && pnpm test && pnpm typecheck && pnpm lint && pnpm build)
     ```
   - Open a PR against `BuidlGuidl/ethevals` noting the quantization, serving runtime, and hardware.

**Done when:** the local site build exits 0 with zero duplicate-trial errors and your PR is open against `BuidlGuidl/ethevals`.

</details>

<details>
<summary>Option B: Hand off a checked archive to maintainers</summary>

Stage only checked, non-withheld jobs first (this excludes private `.publication-secrets/` fingerprints and any job withheld by the secret check), then archive the staged folder:

```sh
uv run python -c "from pathlib import Path; from ethevals.secret_check import stage_artifact; stage_artifact(Path('results/<run-name>'), Path('results/<run-name>-checked'))"
tar -czf <run-name>-results.tar.gz -C results <run-name>-checked
```

**Done when:** `tar -tzf <run-name>-results.tar.gz` lists `<run-name>-checked/rows.jsonl` and `<run-name>-checked/jobs/` with no `.publication-secrets` directory.

</details>

---

## 4. Customizing harnesses, judge, and runner code (agent pointers)

Read these pointers only when going beyond the presets above *(local evaluation only — custom harnesses and non-default judges are not eligible for the public board)*:

- **Use any built-in Harbor harness (no runner edits):** run `uv run python -c "from harbor.models.agent.name import AgentName; print([a.value for a in AgentName])"` to list every built-in name, then declare an entry under `agents:` in `local-model.yaml` following `AgentSettings` in `runner/ethevals/job_config.py` (`name`, `version`, `paid_by`, `cost_limit_usd`, `env`, `required_env`, `required_files`, `kwargs`).
- **Wrap or write a custom harness:** point `import_path: module:ClassName` at a `BaseAgent` subclass. Inspect `runner/ethevals/opencode.py` (wrapping a built-in harness to blank secrets in bash), `runner/ethevals/vanilla.py` (minimal custom `BaseAgent`), `runner/ethevals/jobs.py` (how `AgentConfig` is constructed), and `site/src/labels.ts` (optional display label and logo for local board preview).
- **Change the judge:** `JudgeSettings` in `runner/ethevals/job_config.py` supports switching `paid_by` (`plan` ↔ `api_key`) and changing the Claude `model` or `effort` (changing `judge` alters `checks_hash`). Replacing Claude Code itself with another judge harness (such as Codex) is not config-only — each judged task wires Claude Code across `task.toml` (`[verifier.env]`), `tests/judge.toml`, `tests/judge_credentials.py`, `tests/install_judge.py`, and `tests/agent_judge.py`.
- **Harbor internals & deeper reference:**
  - [Harbor documentation](https://docs.harborframework.com) (pinned to Harbor `0.28.0`) — `BaseAgent` interface, Docker environments, ATIF trajectories, and Harbor CLI options.
  - `docs/harbor.md` — how ETH Evals maps job settings onto Harbor, verifier check records, and standalone Harbor commands.
  - `runner/README.md` — trial identity, scoring, retries, regrades, and refusal classification.
  - `site/README.md` — board build options and `ETHEVALS_ROWS`.
