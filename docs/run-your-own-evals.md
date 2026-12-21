# Run your own evals

Run ETH Evals against a local server (Ollama, LM Studio, `llama-server`, vLLM) or a remote OpenAI-compatible `/v1` API, preview your scores on the local board, and optionally submit a results pull request.

## What to know before you run

ETH Evals runs each task through Harbor and checks the work after the agent or bare model stops. Five pieces shape how a local run works:

1. **How tasks run (and where the network points).**
   Each task declares which **mode** it runs in:
   - **Model only** (`vanilla`): `VanillaAgent` runs on your **host** machine and sends one plain API call per Concepts task (no tools, no web). A local server lives at `http://localhost:<port>/v1`.
   - **Internet** (`internet`): OpenCode runs inside a **Docker container** with a shell, web tools, and task sidecars. Inside Docker, `localhost` is the container itself — reach a local server via `http://host.docker.internal:<port>/v1` on macOS/Windows Docker Desktop. On Linux, bind the local server to `0.0.0.0` (for example `OLLAMA_HOST=0.0.0.0`) so containers can reach it at the Docker bridge IP (typically `172.17.0.1`).
2. **Your job config vs `runner/ethevals/job.yaml`.**
   - `runner/ethevals/job.yaml` lists the models shown on the public board and the agents CI runs. Keep your own run in a separate, untracked `local-model.yaml` passed with `--config`.
   - Keep the `openai/` prefix on `models.<key>.name` (for example `openai/my-model`). Both LiteLLM and Harbor's OpenCode strip `openai/` and send the bare model ID (`my-model`) to your `/v1` server.
3. **OpenCode settings that silently break if omitted.**
   - OpenCode checks `models.dev`, which omits custom models and sometimes lists new models with `tool_call: false` (hiding every tool from the agent). Always declare `tool_call: true`, `reasoning`, and `limit: { context, output }` explicitly under `opencode_config`.
   - Set `OPENCODE_ENABLE_EXA: "true"` beside `EXA_API_KEY` (otherwise OpenCode omits its `websearch` tool) and `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX: '+131072'` (raises OpenCode 1.x's 32k per-call cap; the leading `+` keeps Harbor's `TOKEN` redaction from matching `131072`).
4. **Verifiers, judges, and fork chains.**
   - Code-checked tasks need no external credentials. Judged tasks run a Claude Code **Judge** (Opus 5.5) paid either by your Claude **subscription** (`CLAUDE_CODE_OAUTH_TOKEN`, reserves `$0`) or by API billing (`ANTHROPIC_API_KEY`).
   - Fork tasks start a pinned mainnet **Chain** sidecar and require `MAINNET_RPC_URL` (an Ethereum mainnet archive RPC). If unset, `ethevals plan` defers those tasks instead of failing.
   - Failed trials call a paid post-trial refusal classifier whenever `ANTHROPIC_API_KEY` is set in your shell. Unset `ANTHROPIC_API_KEY` during free local runs if you want zero API spend (failed trials stay plain fails and log a warning).
5. **Plan first, isolate `--rows`, and keep secrets in `env:`.**
   - `ethevals plan` starts no containers. It reads existing rows and your environment, then reports exact `missing` trials, `deferred` tasks, and the `worst_case_usd` admission reserve. That reserve is a pre-flight gate, not a runtime spend cap enforced by OpenCode or `VanillaAgent` — confirm explicit spending intent with the user before any paid agent, judge, or classifier call.
   - Run through `ethevals run` (not raw `harbor run`) so every trial gets `board.json`, task hashes, and a `publication-check.json` secret receipt. Pass `--rows` pointing inside your `--output` folder so your output holds only your own run's rows (not the public board's `results/rows.jsonl`); repeating the same command skips trials already saved there.
   - Never hardcode real API keys in YAML. Pass them via `env:` (and `{env:VAR}` in `opencode_config`) so OpenCode's `shell.env` plugin blanks them in bash tool calls and the publication secret check scans every trial file.

---

## 1. Install and export credentials

Install Git, Python 3.13, `uv`, and Docker with Compose (allocate at least 7 GiB of RAM to Docker for chain sidecars). Install Node.js 22+ and `pnpm 9.14.2` for Step 5, and `gh` (logged in) for Step 6.

```sh
git clone https://github.com/BuidlGuidl/ethevals.git
cd ethevals
uv sync --frozen
```

Start your local `/v1` server (for example Ollama `:11434`, LM Studio `:1234`, `llama-server` `:8080`, or vLLM `:8000`) — or skip starting a local server if you are targeting a remote `/v1` API — and export the variables your run needs:

```sh
export CLAUDE_CODE_OAUTH_TOKEN="..."   # Claude subscription for judged tasks (or ANTHROPIC_API_KEY for API billing)
export MAINNET_RPC_URL="..."           # Mainnet archive RPC for fork tasks (optional; unset defers fork tasks)
export EXA_API_KEY="..."               # Optional: OpenCode web search
```

For a free local run without refusal classification, unset `ANTHROPIC_API_KEY`.

**Done when:** `uv run ethevals --help` exits 0, `docker info` succeeds, and `curl -sf http://localhost:<port>/v1/models` (or your remote `https://.../v1/models` with its auth header) lists your target model ID.

## 2. Write `local-model.yaml`

Save `local-model.yaml` in the repo root (keep it untracked). Check `runner/ethevals/job.yaml` if `harbor_version`, the `opencode` version, or `judge` changed on `main`.

Replace `my-model` with your server's exact model ID, adjust port `11434`, and set `limit.context` / `limit.output` to your model's real limits:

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

<details>
<summary>Using an OpenRouter model</summary>

Copy an existing `vanilla-*` / `opencode-*` pair from `runner/ethevals/job.yaml` (using `openrouter/<org>/<model>` and `OPENROUTER_API_KEY`), and keep `tool_call: true`, `reasoning`, and `limit` inline whenever `models.dev` omits or misreports the model.

</details>

**Done when:** `uv run ethevals plan --config local-model.yaml --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay --modes internet vanilla --rows results/local-smoke/rows.jsonl --output results/local-smoke` exits 0 with valid JSON.

## 3. Smoke-test one non-judged task

Verify host networking and Docker networking on one fast, non-judged task before running every task:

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

Set `<BUDGET>` to `0` when `worst_case_usd` is `0`, or at least `worst_case_usd`.

**Done when:** `results/local-smoke/rows.jsonl` has exactly two rows (one `vanilla`, one `internet`), both with `status` of `passed` or `failed` and zero `error` rows. (To also confirm tool calling on a brand-new model, repeat this smoke step on one code-checked Build task such as `tasks/build/token-governor` in `--modes internet` and check `trajectory.json` for at least one tool call.)

## 4. Plan and run every task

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

## 5. Preview on the local board (optional)

The static board renders only models declared under `models:` in `runner/ethevals/job.yaml`.

1. Temporarily add your model under `models:` **only** in `runner/ethevals/job.yaml` (leave `agents:` unchanged so CI never tries to schedule your endpoint).
2. Start the site in a subshell pointing at your local rows file (path is relative to `site/`):

```sh
(cd site && pnpm install --frozen-lockfile && ETHEVALS_ROWS=../results/<run-name>/rows.jsonl pnpm dev)
```

*(To compare side-by-side with the public board, combine `results/rows.jsonl` and `results/<run-name>/rows.jsonl` into a temporary file and point `ETHEVALS_ROWS` at it.)*

**Done when:** `http://localhost:3000` loads with your model in the leaderboard and opening a score displays its trial details and local trajectory.

## 6. Publish results and open a PR (optional)

Keep `results/<run-name>/` and `local-model.yaml` out of git.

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
   - Append your published rows (safe because Step 4 isolated `--rows` to `results/<run-name>/rows.jsonl`):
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

## Further reference

- `runner/ethevals/job.yaml` — current `harbor_version`, OpenCode version, judge settings, and OpenRouter examples.
- `runner/README.md` — trial identity, scoring, retries, regrades, and refusal classification.
- `docs/harbor.md` — task layout, verifier check records, and standalone Harbor usage.
- `site/README.md` — board build options and `ETHEVALS_ROWS`.
