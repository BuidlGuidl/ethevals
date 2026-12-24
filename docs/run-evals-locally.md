# Run ETH Evals locally

> [!TIP]
> **Using an agent?** Paste this prompt:
>
> ```text
> Read https://ethevals.com/.well-known/agent-skills/run-evals-locally/SKILL.md and help me run ETH Evals locally.
> ```

Every ETH Evals task is a standard [Harbor](https://harborframework.com) folder published in our [Hugging Face dataset](https://huggingface.co/datasets/buidlguidl/ethevals). Pick the path that fits what you are doing:

- **Use Harbor directly (`harbor run`)** to run one task or a small subset with Claude Code, Codex, OpenCode, or any other built-in Harbor harness. No repo clone required; plain Harbor runs both code checks and agent judges.
- **Use the `ethevals` runner (`uv run ethevals`)** to run the full suite (or any subset) with your chosen harness (Claude Code, Codex, OpenCode, a local or remote `/v1` server, or any other Harbor harness), compare your results side-by-side with published ETH Evals trials on the local board, or run **Model only** mode.

**What tasks need on your machine:**

- **Docker with Compose** (give Docker at least 7 GiB of RAM for tasks that run an Ethereum chain container).
- **Code-checked non-fork tasks** need no RPC URL and no judge key.
- **Fork tasks** need `MAINNET_RPC_URL` (an archive RPC serving historical state at each task's pinned block).
- **Judged tasks** run a Claude Code Opus 5.5 judge and need `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`.

---

## 1. Run a single task (or subset) directly with Harbor

No repo clone required. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and Docker, start Docker, then install Harbor:

```sh
uv tool install --python 3.13 harbor==0.28.0
```

Browse the [task folders on Hugging Face](https://huggingface.co/datasets/buidlguidl/ethevals/tree/main/tasks) and pass any task slug to `--include-task-name <slug>` (repeat the flag for multiple tasks).

- **Start with a zero-key task:** `agent-registries` is code-checked and needs no RPC URL or judge credential.
- **Tasks with a fork or judge:** to check what a task requires before running, look for `MAINNET_RPC_URL` in its `environment/docker-compose.yaml` (or the RPC list on the [Hugging Face dataset page](https://huggingface.co/datasets/buidlguidl/ethevals)) for fork tasks, and check `[verifier.env]` in its `task.toml` for `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY` for judged tasks (for example, `treasury-eth-sale` needs both).

Open the harness you want to run:

<details>
<summary><strong>Claude Code</strong>: Claude subscription or Anthropic API key</summary>

With a Claude subscription (`claude setup-token` prints the token):

```sh
export CLAUDE_CODE_OAUTH_TOKEN="your-subscription-token"
export CLAUDE_FORCE_OAUTH=YES

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent claude-code \
  --model anthropic/claude-opus-5-5 \
  --n-concurrent 1
```

With an Anthropic API key instead:

```sh
unset CLAUDE_CODE_OAUTH_TOKEN CLAUDE_FORCE_OAUTH
export ANTHROPIC_API_KEY="your-api-key"

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent claude-code \
  --model anthropic/claude-opus-5-5 \
  --n-concurrent 1
```

</details>

<details>
<summary><strong>Codex</strong>: ChatGPT subscription or OpenAI API key</summary>

With a ChatGPT subscription (run `codex login` first; if Codex uses your OS keychain, sign in with `codex -c 'cli_auth_credentials_store="file"' login`):

```sh
export CODEX_FORCE_AUTH_JSON=YES

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent codex \
  --model openai/gpt-6.3-astra \
  --n-concurrent 1
```

With an OpenAI API key instead:

```sh
unset CODEX_FORCE_AUTH_JSON CODEX_AUTH_JSON_PATH
export OPENAI_API_KEY="your-api-key"

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent codex \
  --model openai/gpt-6.3-astra \
  --n-concurrent 1
```

</details>

<details>
<summary><strong>OpenCode</strong>: OpenRouter</summary>

```sh
export OPENROUTER_API_KEY="your-api-key"

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent opencode \
  --model openrouter/meta/muse-glimmer-1.5 \
  --n-concurrent 1
```

*(For a local or remote custom `/v1` OpenCode server such as Ollama, LM Studio, `llama-server`, or vLLM, use Section 2 below so OpenCode gets the required `tool_call`, context/output limits, and Docker host URL.)*

</details>

<details>
<summary><strong>Any other built-in Harbor harness</strong> (<code>gemini-cli</code>, <code>aider</code>, <code>goose</code>, <code>pi</code>, <code>openhands</code>, etc.)</summary>

Harbor ships ~50 built-in harnesses. Pass any supported `--agent` and `--model` (see the [Harbor documentation](https://docs.harborframework.com) for each harness's environment variables):

```sh
harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent <harbor-agent-name> \
  --model <provider/model-id> \
  --n-concurrent 1
```

*(You can also run a task directly from a local clone with `harbor run -p tasks/agent-registries ...`, or verify a task works with `--agent oracle`.)*

</details>

Inspect the saved trial, verifier checks, and full trajectory locally:

```sh
harbor view jobs/
```

**Done when:** `harbor run` exits 0 and `harbor view jobs/` shows your trial's reward, check details, and trajectory (if a judged task errors with `The judge needs CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY`, export one of those credentials and re-run).

---

## 2. Run the full suite or a local `/v1` model with the `ethevals` runner

Clone the repo and install the runner (Git, Python 3.13, `uv`, and Docker with Compose):

```sh
git clone https://github.com/BuidlGuidl/ethevals.git
cd ethevals
uv sync --frozen
```

Export the shared credentials your run needs (all optional if you only run code-checked non-fork tasks):

```sh
export CLAUDE_CODE_OAUTH_TOKEN="..."   # Claude subscription for judged tasks (or switch judge to ANTHROPIC_API_KEY)
export MAINNET_RPC_URL="..."           # Mainnet archive RPC for fork tasks (unset defers fork tasks cleanly)
export EXA_API_KEY="..."               # Needed for OpenCode web search (Claude Code & Codex have built-in search)
```

**Four things to know about the `ethevals` runner:**

- **Modes (`agent` vs `model-only`):**
  - `agent`: tests a model in its harness end-to-end across all four pillars. Runs your chosen harness inside a Docker container at real-user defaults, with its shell, files, tools, internet access, web search, environment, and any sidecars.
  - `model-only` (**Model only**): tests what a model knows on its own on Knowledge questions. Sends the instruction in one plain API call from your host via LiteLLM, with no harness, no tools, no internet, and no environment.
  - Always pass `--modes`. Without it, the runner covers every mode in the config, and `job.yaml` also lists `skills`, an experiment that the public board leaves out.
- **Pick tasks:** `--tasks` takes task folders, and `--pillars` takes any of `knowledge`, `build`, `act`, and `security`. Without either, the runner covers every task.
- **Plan first & isolate `--rows`:** Run `ethevals plan` before `ethevals run` to inspect `missing`, `deferred`, and `worst_case_usd`, and confirm spend before any paid call (OpenCode and Model only calls have no runtime spend cap). Always pass `--rows results/<run-name>/rows.jsonl --output results/<run-name>` so your local trials stay separate from `results/rows.jsonl` (re-running skips trials already saved).
- **Zero-spend local runs:** Unset `ANTHROPIC_API_KEY` during free local runs so failed trials skip the paid post-trial classifier. Pass real API keys via `env:` and `{env:VAR}`, never literal strings in YAML.

### Step A: Pick your config

<details>
<summary><strong>Built-in presets (zero custom YAML)</strong>: Claude Code, Codex, or OpenRouter</summary>

[`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) already defines the preset agents (`claude-code-*`, `codex-*`, `opencode-*`, `model-only-*`):

- **Claude Code subscription:** export `CLAUDE_CODE_OAUTH_TOKEN` above and use an agent key such as `claude-code-opus-5.5` or `claude-code-fable-5.2`.
- **Codex subscription:** run `codex login` (tokens expire after ~10 days; the runner requires at least 4 hours remaining) and use an agent key such as `codex-gpt-6.3-astra`.
- **OpenRouter via OpenCode or Model only:** `export OPENROUTER_API_KEY="..."` and use an agent key such as `opencode-muse-glimmer-1.5` or `model-only-muse-glimmer-1.5`.

Verify your agent plans cleanly:

```sh
uv run ethevals plan \
  --agents claude-code-opus-5.5 \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent \
  --n-attempts 1 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

**Done when:** the command exits 0 and prints valid JSON with 1 missing trial.

</details>

<details>
<summary><strong>Local server or remote custom <code>/v1</code> model</strong>: Ollama, LM Studio, <code>llama-server</code>, vLLM, or custom API</summary>

Start your local `/v1` server (for example Ollama `:11434`, LM Studio `:1234`, `llama-server` `:8080`, or vLLM `:8000`), or skip this for a remote `/v1` API, and confirm `/v1/models` lists your target model ID. For a zero-spend local run, unset `ANTHROPIC_API_KEY`.

**Local server URLs:** `model-only` runs on your host, so `api_base` uses `http://localhost:<port>/v1`. `agent` runs OpenCode inside a Docker container where `localhost` is the container itself: use `http://host.docker.internal:<port>/v1` on macOS/Windows Docker Desktop, or bind your server to `0.0.0.0` (for example `OLLAMA_HOST=0.0.0.0`) and use the Docker bridge IP (typically `172.17.0.1`) on Linux.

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
modes: [model-only, agent]
models:
  my-model:
    name: openai/my-model
    effort: null # Set low, medium, or high only if the endpoint accepts reasoning_effort.
agents:
  model-only-my-model:
    import_path: ethevals.model_only:ModelOnlyAgent
    version: 0.1.0
    model: my-model
    modes: [model-only]
    paid_by: free
    cost_limit_usd: 0.0
    kwargs:
      completion:
        api_base: http://localhost:11434/v1
        api_key: local
  opencode-my-model:
    harness: opencode
    import_path: ethevals.opencode:OpenCode
    version: 1.18.33
    model: my-model
    modes: [agent]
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
3. On `model-only-my-model`, remove `api_key: local` from `kwargs.completion` and add `env: { OPENAI_API_KEY: '${OPENAI_API_KEY:-}' }`.
4. On `opencode-my-model`, set `apiKey: "{env:OPENAI_API_KEY}"` under `opencode_config.provider.openai.options` and add `OPENAI_API_KEY: '${OPENAI_API_KEY:-}'` under `env:`.
5. If billed per token, set `paid_by: api_key` and explicit `cost_limit_usd` values (for example `2.0` for Model only and `20.0` for Agent mode).

Verify the config plans cleanly:

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent model-only \
  --n-attempts 1 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

**Done when:** the command exits 0 and prints valid JSON with 2 missing trials.

</details>

### Step B: Run one task first, then run the full suite

Confirm spend before any paid call, and set `--budget` to `0` when `worst_case_usd` is `0` (or at least `worst_case_usd`).

<details>
<summary>Run one task (or a subset) through the runner</summary>

With `local-model.yaml` (pass one or more `tasks/<slug>` folders to `--tasks`):

```sh
uv run ethevals run \
  --config local-model.yaml \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent model-only \
  --n-attempts 1 \
  --budget <BUDGET> \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

With a built-in preset from [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml):

```sh
uv run ethevals run \
  --agents claude-code-opus-5.5 \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent \
  --n-attempts 1 \
  --budget 0 \
  --rows results/local-smoke/rows.jsonl \
  --output results/local-smoke
```

**Done when:** `results/local-smoke/rows.jsonl` has checked rows with `status` of `passed` or `failed` and zero `error` rows. *(To also verify tool calling on a brand-new `/v1` model, repeat on one code-checked Build task such as `tasks/token-governor` in `--modes agent` and check `trajectory.json` for at least one tool call.)*

</details>

<details>
<summary>Run the full suite</summary>

Plan first (for a built-in preset, replace `--config local-model.yaml` with `--agents <agent-key>` and select its supported `--modes`; for part of the suite, add `--pillars`, such as `--pillars build act`):

```sh
uv run ethevals plan \
  --config local-model.yaml \
  --modes agent model-only \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Inspect `deferred`, `missing`, and `worst_case_usd`. Confirm spend before any paid call, then run:

```sh
uv run ethevals run \
  --config local-model.yaml \
  --modes agent model-only \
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

<details>
<summary>Preview and compare your scores on the local board</summary>

Requires Node.js 22+ and `pnpm 9.14.2`. The board renders only models declared under `models:` in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml).

1. If your model is not already in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml), temporarily add it under `models:` **only** (leave `agents:` unchanged).
2. View your local run on its own (path is relative to `site/`):

```sh
(cd site && pnpm install --frozen-lockfile && ETHEVALS_ROWS=../results/<run-name>/rows.jsonl pnpm dev)
```

3. **Compare side-by-side against published ETH Evals trials:** for a new model not already in `results/rows.jsonl`, combine both files and point `ETHEVALS_ROWS` at the combined file:

```sh
cat results/rows.jsonl results/<run-name>/rows.jsonl > results/<run-name>/combined.jsonl
(cd site && ETHEVALS_ROWS=../results/<run-name>/combined.jsonl pnpm dev)
```

**Done when:** `http://localhost:3000` loads with your model in the leaderboard and opening a score displays its trial details and local trajectory.

</details>

---

## 3. Going further

<details>
<summary><strong>Customize harnesses, judge, or runner code</strong> (pointers for coding agents)</summary>

- **Use any built-in Harbor harness in `local-model.yaml` (no runner edits):** list available built-in harness names, then declare an entry under `agents:` following `AgentSettings` in [`job_config.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job_config.py) (`harness`, `version`, `paid_by`, `cost_limit_usd`, `env`, `required_env`, `required_files`, `kwargs`):

```sh
uv run python -c "from harbor.models.agent.name import AgentName; print([a.value for a in AgentName])"
```

- **Wrap or write a custom harness:** point `import_path: module:ClassName` at a `BaseAgent` subclass. Inspect [`opencode.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/opencode.py) (wrapping a built-in harness to blank secrets in bash), [`model_only.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/model_only.py) (the Model only LiteLLM wrapper), [`jobs.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/jobs.py) (how `AgentConfig` is constructed), and [`labels.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/src/labels.ts) (optional display label and logo for local board preview).
- **Change the judge:** `JudgeSettings` in [`job_config.py`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job_config.py) supports switching `paid_by` (`plan` ↔ `api_key`) and changing the Claude `model` or `effort` (changing `judge` alters `checks_hash`). Replacing Claude Code itself with another judge harness (such as Codex) is not config-only: each judged task wires Claude Code across `task.toml` (`[verifier.env]`), `tests/judge.toml`, `tests/judge_credentials.py`, `tests/install_judge.py`, and `tests/agent_judge.py`.
- **Harbor internals & deeper reference:**
  - [Harbor documentation](https://docs.harborframework.com) (pinned to Harbor `0.28.0`): `BaseAgent` interface, Docker environments, ATIF trajectories, and Harbor CLI options.
  - [`docs/harbor.md`](https://github.com/BuidlGuidl/ethevals/blob/main/docs/harbor.md): how ETH Evals maps job settings onto Harbor, verifier check records, and standalone Harbor commands.
  - [`runner/README.md`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/README.md): trial identity, scoring, retries, regrades, and refusal classification.
  - [`site/README.md`](https://github.com/BuidlGuidl/ethevals/blob/main/site/README.md): board build options and `ETHEVALS_ROWS`.

</details>

<details>
<summary><strong>Want to submit your results to <code>ethevals.com</code>?</strong> (eligibility & PR handoff)</summary>

To keep scores comparable and maintained as new tasks are added to `ethevals.com`, public board submissions require:

- The **default Opus 5.5 Claude Code judge** and **every task** (with `MAINNET_RPC_URL` set).
- A **board harness** (`claude-code`, `codex`, or `opencode`) plus **Model only** calls on Knowledge tasks.
- A **model available on OpenRouter** (or Anthropic / OpenAI) so CI can automatically run future new tasks on it without requiring manual re-runs. For the cleanest handoff, run the initial sweep with your own `OPENROUTER_API_KEY` using the exact `openrouter/<org>/<model>` ID so saved rows match the [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml) agent identity 1:1. If you ran locally or through another `/v1` provider for a model that is also live on OpenRouter, include the quantization, serving runtime, hardware, and OpenRouter model ID in your PR.

Requires `gh` (logged in). Keep `results/<run-name>/` and `local-model.yaml` out of git.

1. Stage only checked, non-withheld jobs first (excludes private `.publication-secrets/` fingerprints and any job withheld by the secret check), then archive the staged folder:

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
   - Add the model under `models:` and its OpenRouter `agents:` entries (`model-only-*` and `opencode-*`) in [`job.yaml`](https://github.com/BuidlGuidl/ethevals/blob/main/runner/ethevals/job.yaml).
   - Add its display label in [`labels.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/src/labels.ts) and a matching test row in [`board.test.ts`](https://github.com/BuidlGuidl/ethevals/blob/main/site/tests/board.test.ts).
   - Verify the site builds cleanly:

```sh
(cd site && pnpm install --frozen-lockfile && pnpm test && pnpm typecheck && pnpm lint && pnpm build)
```

4. Open a PR against `BuidlGuidl/ethevals` linking your fork's `results-<run-name>` release URL and noting the OpenRouter model ID (plus quantization, serving runtime, and hardware if run locally).

**Done when:** `tar -tzf <run-name>-results.tar.gz` lists `<run-name>-checked/rows.jsonl` and `<run-name>-checked/jobs/` with no `.publication-secrets` directory, the local site build exits 0, and your PR links the fork release.

</details>
