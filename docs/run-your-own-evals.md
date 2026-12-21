# Run your own evals

Run ETH Evals with your Claude Code or Codex subscription, an OpenRouter key, a local or remote OpenAI-compatible `/v1` server, or another Harbor harness — preview scores locally, and optionally submit results to the public board.

> [!NOTE]
> **Submitting a score to `ethevals.com`?** See [Submit results to the public board](#submit-results-to-the-public-board) below for board eligibility rules (default Opus 5.5 Claude Code judge, full task coverage with `MAINNET_RPC_URL`, a board harness, and a model available on OpenRouter, Anthropic, or OpenAI so CI can keep it current on future tasks). Local-only models, custom judges, task subsets, or other harnesses work locally, just not for public board submissions.

## How ETH Evals runs (the presets)

ETH Evals runs each task through Harbor and checks the work after the agent or bare model stops. Four presets shape every run:

- **Harnesses & models:** [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) ships presets for Claude Code (subscription), Codex (subscription), OpenCode (OpenRouter), and bare-model calls (via LiteLLM). You can run those directly with `--agents`, point OpenCode and bare-model calls at any local or remote `/v1` server with `--config`, or plug in another built-in Harbor harness.
- **Modes & networks:** **Model only** (`vanilla`) sends one plain API call via LiteLLM from your host (`http://localhost:<port>/v1`) — no harness, no tools, no web. **Internet** (`internet`) runs an agent inside Docker, where `localhost` is the container itself — use `http://host.docker.internal:<port>/v1` on macOS/Windows Docker Desktop, or bind the local server to `0.0.0.0` (for example `OLLAMA_HOST=0.0.0.0`) and use the Docker bridge IP (typically `172.17.0.1`) on Linux.
- **Tasks, forks & judge:** Code-checked tasks need no external keys. Fork tasks require `MAINNET_RPC_URL` (unset defers them). Judged tasks pin Claude Code on Opus 5.5 (`CLAUDE_CODE_OAUTH_TOKEN` subscription or `ANTHROPIC_API_KEY`). Unset `ANTHROPIC_API_KEY` during zero-spend runs so failed trials skip the paid post-trial refusal classifier.
- **Plan, run & safety:** Run `ethevals plan` first (starts no containers; prints `missing`, `deferred`, and the `worst_case_usd` admission reserve — confirm spend before any paid call, since OpenCode and bare-model calls have no runtime cap). Always execute through `ethevals run` (writes `board.json`, task hashes, and `publication-check.json` secret receipts) with `--rows` inside `--output` (keeps your rows separate from `results/rows.jsonl` and skips trials already saved). Pass real API keys via `env:` and `{env:VAR}`, never literal strings in YAML.

---

## 1. Install and export credentials

Install Git, Python 3.13, `uv`, and Docker with Compose (allocate at least 7 GiB of RAM to Docker for chain sidecars). Install Node.js 22+ and `pnpm 9.14.2` for local board previews, and `gh` (logged in) for PR submission.

```sh
git clone https://github.com/BuidlGuidl/ethevals.git
cd ethevals
uv sync --frozen
```

Export the shared credentials your run needs:

```sh
export CLAUDE_CODE_OAUTH_TOKEN="..."   # Claude subscription for judged tasks (required unless judge uses ANTHROPIC_API_KEY)
export MAINNET_RPC_URL="..."           # Mainnet archive RPC for fork tasks (unset defers fork tasks; required for board PRs)
export EXA_API_KEY="..."               # Optional: OpenCode web search
```

*(No Claude subscription or `ANTHROPIC_API_KEY`? You can still run code-checked tasks via `--tasks`, though partial runs cannot be submitted to the public board.)*

---

## 2. Pick your path

Open the path that matches how you are running your model:

<details>
<summary><strong>Path A — Claude Code or Codex subscription (or OpenRouter)</strong> — zero custom YAML</summary>

[`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) already defines the board's agents (`claude-code-*`, `codex-*`, `opencode-*`, `vanilla-*`):

- **Claude Code subscription:** `CLAUDE_CODE_OAUTH_TOKEN` is already exported above. Pick an agent key such as `claude-code-opus-5.5` or `claude-code-fable-5.2`.
- **Codex subscription:** run `codex login` (writes `~/.codex/auth.json`; tokens expire after ~10 days and the runner requires at least 4 hours remaining). Pick an agent key such as `codex-gpt-6.3-astra`.
- **OpenRouter via OpenCode:** `export OPENROUTER_API_KEY="..."` and pick an agent key such as `opencode-muse-glimmer-1.5` or `vanilla-muse-glimmer-1.5`.

Verify your chosen agent key plans cleanly (substituting your agent key if different):

```sh
uv run ethevals plan \
  --agents claude-code-opus-5.5 \
  --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay \
  --modes internet \
  --n-attempts 1 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

**Done when:** the command exits 0 and prints valid JSON with 1 missing trial.

</details>

<details>
<summary><strong>Path B — Local server or remote custom <code>/v1</code> model</strong> — Ollama, LM Studio, <code>llama-server</code>, vLLM, or custom API</summary>

Start your local `/v1` server (for example Ollama `:11434`, LM Studio `:1234`, `llama-server` `:8080`, or vLLM `:8000`) — or skip this for a remote `/v1` API — and verify `/v1/models` lists your target model ID. For a zero-spend local run, unset `ANTHROPIC_API_KEY`.

Save `local-model.yaml` in the repo root (keep it untracked). Keep the `openai/` prefix on `models.<key>.name` (both LiteLLM and OpenCode strip it before calling your server), and keep `tool_call: true`, `reasoning`, `limit`, `OPENCODE_ENABLE_EXA: "true"`, and `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX: '+131072'` explicit so OpenCode never falls back to stale `models.dev` metadata or disables `websearch`. Check [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) if `harbor_version`, the `opencode` version, or `judge` changed on `main`.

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

**Using a remote custom `/v1` endpoint instead of localhost?**
1. Export your key as `OPENAI_API_KEY` (LiteLLM reads `OPENAI_API_KEY` from the host environment for Model only calls).
2. Replace `api_base` and `baseURL` with the remote `https://.../v1` URL.
3. On `vanilla-my-model`, remove `api_key: local` from `kwargs.completion` and add `env: { OPENAI_API_KEY: '${OPENAI_API_KEY:-}' }`.
4. On `opencode-my-model`, set `apiKey: "{env:OPENAI_API_KEY}"` under `opencode_config.provider.openai.options` and add `OPENAI_API_KEY: '${OPENAI_API_KEY:-}'` under `env:`.
5. If billed per token, set `paid_by: api_key` and explicit `cost_limit_usd` values (for example `2.0` for Model only and `20.0` for Internet).

Verify the config plans cleanly:

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --tasks tasks/concepts/accounts-1271-permit2-cross-account-replay \
  --modes internet vanilla \
  --n-attempts 1 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

**Done when:** the command exits 0 and prints valid JSON with 2 missing trials.

</details>

<details>
<summary><strong>Path C — Another Harbor harness</strong> — <code>gemini-cli</code>, <code>aider</code>, <code>goose</code>, <code>pi</code>, <code>cursor-cli</code>, <code>openhands</code>, etc.</summary>

Harbor supports ~50 built-in harnesses directly in `local-model.yaml` with zero runner code edits *(local evaluation only — see [Submit results to the public board](#submit-results-to-the-public-board))*. Open [Section 5](#5-customizing-harnesses-judge-and-runner-code-agent-pointers) to list built-in harness names and see the `AgentSettings` fields, then run Steps 3–4 below.

</details>

---

## 3. Smoke-test one task, then run every task

Verify networking, credentials, and Docker on one fast, code-checked task first, then plan and execute the full set. Confirm spend with the user before any paid call, and set `<BUDGET>` to `0` when `worst_case_usd` is `0` (or at least `worst_case_usd`).

<details>
<summary>Smoke-test commands (Path B / C — <code>local-model.yaml</code>)</summary>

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

**Done when:** `results/local-smoke/rows.jsonl` has two checked rows (`vanilla` and `internet`) with `status` of `passed` or `failed` and zero `error` rows. *(To also verify tool calling on a brand-new `/v1` model, repeat on one code-checked Build task such as `tasks/build/token-governor` in `--modes internet` and check `trajectory.json` for at least one tool call.)*

</details>

<details>
<summary>Smoke-test commands (Path A — Claude Code / Codex subscription or OpenRouter)</summary>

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

**Done when:** `results/local-smoke/rows.jsonl` has one checked `internet` row with `status` of `passed` or `failed` and zero `error` rows.

</details>

<details>
<summary>Full-run commands (plan and run every task)</summary>

Plan first (for Path A, replace `--config local-model.yaml` with `--agents <agent-key>` and select its supported `--modes`):

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --modes internet vanilla \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Inspect `deferred` (missing host variables such as `MAINNET_RPC_URL`), `missing` (trial count), and `worst_case_usd`. Confirm spend before any paid call, then run:

```sh
uv run ethevals run \
  --config local-model.yaml \
  --modes internet vanilla \
  --budget <BUDGET> \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Browse raw Harbor jobs anytime:

```sh
uv run harbor view results/<run-name>/jobs
```

**Done when:** re-running the `plan` command above prints `"missing": []` and `"deferred": []` (or only intentionally skipped fork tasks when `MAINNET_RPC_URL` is unset).

</details>

---

## 4. Preview locally and submit results

### Preview on the local board

The static board renders only models declared under `models:` in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml).

<details>
<summary>Commands to preview your results locally</summary>

1. If your model is not already in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml), temporarily add it under `models:` **only** (leave `agents:` unchanged so CI never tries to schedule your endpoint).
2. Start the site in a subshell pointing at your local rows file (path is relative to `site/`):

```sh
(cd site && pnpm install --frozen-lockfile && ETHEVALS_ROWS=../results/<run-name>/rows.jsonl pnpm dev)
```

*(To compare side-by-side with the public board, combine `results/rows.jsonl` and `results/<run-name>/rows.jsonl` into a temporary file and point `ETHEVALS_ROWS` at it.)*

**Done when:** `http://localhost:3000` loads with your model in the leaderboard and opening a score displays its trial details and local trajectory.

</details>

### Submit results to the public board

To keep scores comparable and maintained as new tasks are added to `ethevals.com`, public board PRs must use:

- The **default Opus 5.5 Claude Code judge** and **full task coverage** (with `MAINNET_RPC_URL` set).
- A **board harness** (`claude-code`, `codex`, or `opencode` + bare-model calls).
- A **model available on OpenRouter** (or Anthropic / OpenAI) so CI can automatically run future new tasks on it without requiring manual re-runs from the contributor. For the cleanest handoff, run the initial sweep with your own `OPENROUTER_API_KEY` using the exact `openrouter/<org>/<model>` ID so your saved rows match the [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) agent identity 1:1 (CI then skips already-completed tasks and only pays for future tasks). If you ran locally or through another `/v1` provider for a model that is also live on OpenRouter, include the quantization, serving runtime, hardware, and OpenRouter model ID in the PR.

Keep `results/<run-name>/` and `local-model.yaml` out of git.

<details>
<summary>Package checked jobs and upload to a GitHub Release on your fork</summary>

1. Stage only checked, non-withheld jobs first (this excludes private `.publication-secrets/` fingerprints and any job withheld by the secret check), then archive the staged folder:

```sh
uv run python -c "from pathlib import Path; from ethevals.secret_check import stage_artifact; stage_artifact(Path('results/<run-name>'), Path('results/<run-name>-checked'))"
tar -czf <run-name>-results.tar.gz -C results <run-name>-checked
```

2. Upload the archive to a GitHub Release on your fork (a maintainer will pull this single file and mirror the full trials onto BuidlGuidl's Harbor Hub org and `BuidlGuidl/ethevals` Releases):

```sh
gh release create "results-<run-name>" <run-name>-results.tar.gz \
  --repo YOUR_GITHUB_USER/ethevals \
  --title "results-<run-name>" \
  --notes "Checked ETH Evals trial archive for <run-name>."
```

3. On a branch from `main`:
   - Add the model under `models:` and its OpenRouter `agents:` entries (`vanilla-*` and `opencode-*`) in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml).
   - Add its display label in [`labels.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/src/labels.ts) and a matching test row in [`board.test.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/tests/board.test.ts).
   - Verify the site builds cleanly:

```sh
(cd site && pnpm install --frozen-lockfile && pnpm test && pnpm typecheck && pnpm lint && pnpm build)
```

4. Open a PR against `BuidlGuidl/ethevals` linking your fork's `results-<run-name>` release URL and noting the OpenRouter model ID, plus quantization, serving runtime, and hardware if run locally.

**Done when:** `tar -tzf <run-name>-results.tar.gz` lists `<run-name>-checked/rows.jsonl` and `<run-name>-checked/jobs/` with no `.publication-secrets` directory, the local site build exits 0, and your PR links the fork release.

</details>

---

## 5. Customizing harnesses, judge, and runner code (agent pointers)

Read these pointers only when going beyond the presets above *(local evaluation only — custom harnesses and non-default judges are not eligible for the public board)*:

<details>
<summary>Harness, judge, and Harbor pointers for coding agents</summary>

- **Use any built-in Harbor harness (no runner edits):** list available built-in harness names, then declare an entry under `agents:` in `local-model.yaml` following `AgentSettings` in [`job_config.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job_config.py) (`name`, `version`, `paid_by`, `cost_limit_usd`, `env`, `required_env`, `required_files`, `kwargs`):

```sh
uv run python -c "from harbor.models.agent.name import AgentName; print([a.value for a in AgentName])"
```

- **Wrap or write a custom harness:** point `import_path: module:ClassName` at a `BaseAgent` subclass. Inspect [`opencode.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/opencode.py) (wrapping a built-in harness to blank secrets in bash), [`vanilla.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/vanilla.py) (the bare-model LiteLLM wrapper), [`jobs.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/jobs.py) (how `AgentConfig` is constructed), and [`labels.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/src/labels.ts) (optional display label and logo for local board preview).
- **Change the judge:** `JudgeSettings` in [`job_config.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job_config.py) supports switching `paid_by` (`plan` ↔ `api_key`) and changing the Claude `model` or `effort` (changing `judge` alters `checks_hash`). Replacing Claude Code itself with another judge harness (such as Codex) is not config-only — each judged task wires Claude Code across `task.toml` (`[verifier.env]`), `tests/judge.toml`, `tests/judge_credentials.py`, `tests/install_judge.py`, and `tests/agent_judge.py`.
- **Harbor internals & deeper reference:**
  - [Harbor documentation](https://docs.harborframework.com) (pinned to Harbor `0.28.0`) — `BaseAgent` interface, Docker environments, ATIF trajectories, and Harbor CLI options.
  - [`docs/harbor.md`](https://github.com/BuidlGuidl/ethevals/blob/main/docs/harbor.md) — how ETH Evals maps job settings onto Harbor, verifier check records, and standalone Harbor commands.
  - [`runner/README.md`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/README.md) — trial identity, scoring, retries, regrades, and refusal classification.
  - [`site/README.md`](https://github.com/BuidlGuidl/ethevals/blob/main/site/README.md) — board build options and `ETHEVALS_ROWS`.

</details>
