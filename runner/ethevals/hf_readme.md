# ETH Evals

ETH Evals measures how well models handle real Ethereum work. Build, Act, and Security tasks run each model in a coding harness, such as Claude Code, Codex, or OpenCode.
Tasks sit in four pillars: Build, Act, Security, and Knowledge. Security tasks include smart contract audits.
Knowledge tasks are questions. They run in the Model only mode, where the model answers alone in one API call, with no harness, no tools, and no web.
They also run in the Agent mode, so the board can compare the model alone with the model in its harness.

Each task contains an instruction, an environment, checks, and a working solution.
You can run these folders with [Harbor](https://harborframework.com), without installing ETH Evals.

## What you need

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and Docker with Compose.
Start Docker, then install Harbor:

```sh
uv tool install --python 3.13 harbor==0.28.0
```

For a task with a chain, give Docker at least 7 GiB of memory.

## Try a task without credentials

The [agent registries task](https://github.com/BuidlGuidl/ethevals/blob/main/tasks/agent-registries/README.md) asks which ERC defines registries for AI agents.
It needs no RPC URL or judge key.

Run its bundled solution:

```sh
harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent oracle \
  --n-concurrent 1
```

`oracle` applies the solution and runs the checks.
It checks that the task works; it does not measure a real agent.
A real agent needs a model API key or subscription authentication.

## Tasks that need a chain or an agent judge

Some tasks need an RPC URL to fork a chain.
Tasks with an agent judge need either `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` for judging.
The subscription token wins when both are set.
Plain Harbor runs the criteria as well as the code checks, with no ETH Evals install.
Judge tools install from the task's own tests.

For example, the [treasury ETH sale task](https://github.com/BuidlGuidl/ethevals/blob/main/tasks/treasury-eth-sale/README.md) asks an agent to write and run a quarterly sale script.
It uses both a mainnet fork at block 26,260,992 and an agent judge.

This example uses OpenCode through OpenRouter.
Set these variables in your shell:

```sh
export MAINNET_RPC_URL='your-mainnet-rpc-url'
export CLAUDE_CODE_OAUTH_TOKEN='your-claude-subscription-token'
export OPENROUTER_API_KEY='your-agent-api-key'
```

The RPC provider must serve historical state at the pinned block.
The Claude subscription pays for the judge in this example.
To use API billing for the judge, unset the subscription token and set `ANTHROPIC_API_KEY` instead.
The OpenRouter key pays for the agent's model calls.

Run the task:

```sh
harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name treasury-eth-sale \
  --agent opencode \
  --model openrouter/moonshotai/kimi-k3.1-pro \
  --n-concurrent 1
```

This uses your credentials and can incur API charges.
Harbor saves the results under `jobs/`.
A trial passes when its reward is 1.

## Choose your agent

Each example below runs the agent registries task, which needs no RPC URL or judge key.
Choose one agent and set up its credentials.

A ChatGPT or Claude subscription can pay for the agent.
For the treasury task, keep the RPC URL and judge key from the earlier example.
Either judge credential works with plain Harbor.

<details>
<summary>Codex with a ChatGPT subscription or OpenAI API key</summary>

### With a ChatGPT subscription

Install [Codex](https://developers.openai.com/codex/cli/), then sign in and run the task:

```sh
codex login
export CODEX_FORCE_AUTH_JSON=YES

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent codex \
  --model openai/gpt-6-astra \
  --n-concurrent 1
```

Harbor reads `~/.codex/auth.json` and copies it into the task's container.
If Codex uses your OS credential store, sign in with `codex -c 'cli_auth_credentials_store="file"' login` first.
If your login file lives elsewhere, run `export CODEX_AUTH_JSON_PATH='/path/to/auth.json'`.
See [Codex authentication](https://developers.openai.com/codex/auth) for login and storage options.

### With an OpenAI API key

Clear the subscription settings, set your key, and run the task:

```sh
unset CODEX_FORCE_AUTH_JSON CODEX_AUTH_JSON_PATH
export OPENAI_API_KEY='your-agent-api-key'

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent codex \
  --model openai/gpt-6-astra \
  --n-concurrent 1
```

</details>

<details>
<summary>Claude Code with a Claude subscription or Anthropic API key</summary>

### With a Claude subscription

Install [Claude Code](https://code.claude.com/docs/en/setup), then create a token:

```sh
claude setup-token
```

Copy the returned token into `CLAUDE_CODE_OAUTH_TOKEN`, then run the task:

```sh
export CLAUDE_CODE_OAUTH_TOKEN='your-subscription-token'
export CLAUDE_FORCE_OAUTH=YES

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent claude-code \
  --model anthropic/claude-opus-5-5 \
  --n-concurrent 1
```

`CLAUDE_FORCE_OAUTH` tells Harbor to use the subscription for the agent.

### With an Anthropic API key

Clear the subscription settings, set your key, and run the task:

```sh
unset CLAUDE_CODE_OAUTH_TOKEN CLAUDE_FORCE_OAUTH
export ANTHROPIC_API_KEY='your-api-key'

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent claude-code \
  --model anthropic/claude-opus-5-5 \
  --n-concurrent 1
```

For a judged task, the same Anthropic API key can pay for its judge.
If the subscription token is also set, the judge uses the subscription instead.

</details>

<details>
<summary>OpenCode with OpenRouter</summary>

Set your OpenRouter key and run the task:

```sh
export OPENROUTER_API_KEY='your-agent-api-key'

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent opencode \
  --model openrouter/moonshotai/kimi-k3.1-pro \
  --n-concurrent 1
```

The treasury example already uses this setup.
Its judge credential pays for the judge separately.

</details>

## Before running another task

Browse the [task folders](https://huggingface.co/datasets/buidlguidl/ethevals/tree/main/tasks).
Use the folder name with `--include-task-name`, such as `agent-registries`.

Read the task's README for its instruction and checks.
Then check its configuration:

- `environment/docker-compose.yaml` names any required RPC variables and the fork block.
- `[verifier.env]` in `task.toml` names the judge credential, if the task needs one.

For example, the treasury task declares its [RPC requirement](https://github.com/BuidlGuidl/ethevals/blob/main/tasks/treasury-eth-sale/environment/docker-compose.yaml) and [judge key](https://github.com/BuidlGuidl/ethevals/blob/main/tasks/treasury-eth-sale/task.toml) separately.
Agent credentials are additional to these task requirements.

With neither judge credential, a judged task writes no score and starts no judge.
The verifier log and `judge-error.txt` say: `The judge needs CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY.`
Harbor reports a trial error; read `jobs/JOB/TRIAL/verifier/test-stdout.txt` for the reason.
This applies to oracle runs too. Tasks without judges need no judge credential.
The plain-Harbor proof of a Model only question took about two minutes and $0.16 in cost-equivalent.
Browser proofs took about seven to ten minutes and $1.21 to $1.84 in cost-equivalent.

<details>
<summary>RPC variables from the exported folders</summary>

These names come from each task's Compose file.
Compose stops with the message if a value is missing or empty.

{requirements}

</details>

See the [Harbor guide](https://github.com/BuidlGuidl/ethevals/blob/main/docs/harbor.md) for more run options.
To write a task, read [Add a task](https://github.com/BuidlGuidl/ethevals/blob/main/docs/add-a-task.md).

Every task includes its solution, and those solutions can appear in training data.
Scores alone do not establish unseen Ethereum knowledge.
