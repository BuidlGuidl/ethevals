---
status: accepted, amended by ADR-0054
---

[ADR 0054](0054-v2-evaluation-modes.md) renames the `internet` and `vanilla` modes to `agent` and `model-only`, updates the `vanilla-*` job keys to `model-only-*`, and renames the routing guard test to `test_opencode_and_model_only_send_the_same_openrouter_routing_for_a_model`.

# Enable OpenCode's Exa web search and route open models to low-cost providers

[ADR 0010](0010-run-tasks-on-harbor.md) decided that OpenCode keeps Exa for web search, and `job.yaml` passes `EXA_API_KEY` to every OpenCode agent.
OpenCode 1.18.33 drops its `websearch` tool for OpenRouter models unless `OPENCODE_ENABLE_EXA` is set, and `job.yaml` never set it.
Across all 826 saved Internet trials of the 7 OpenCode agents on the board as of 2026-12-18, the agents called `websearch` 0 times and `webfetch` 390 times.
So every OpenCode trial in the Internet mode ran without the search tool the other harnesses have.

## The decision

- **All 7 OpenCode agents set `OPENCODE_ENABLE_EXA: "true"`.** It sits in `job.yaml` next to `EXA_API_KEY`. OpenCode stays on 1.18.33, and `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX` stays `+131072` ([ADR 0015](0015-raise-opencode-output-limit-until-harbor-runs-opencode-2.md)).
- **Tests guard it.** `test_every_opencode_agent_can_search_the_web` fails when any OpenCode agent in `job.yaml` lacks the setting. The Docker check from [ADR 0040](0040-install-opencode-plugin-package-with-the-harness.md), `test_opencode_starts_without_installing_its_plugin_package`, now also parses OpenCode's loaded config to verify GLM 5.3's OpenRouter provider order and runs `opencode debug agent build` against the configured OpenRouter model to assert `"websearch": true`.
- **GLM 5.3, Kimi K3.1 Pro and Ergo 1.0 ask OpenRouter for low-cost providers first.** Each order is a YAML anchor on the bare model's `vanilla-*` entry, under `kwargs.completion.extra_body.provider`, and the `opencode-*` entry reuses it under `opencode_config.provider.openrouter.models.<model id>.options.provider`. This is the pattern Neon's `*neon-flex-first` set in [PR #127](https://github.com/buidlguidl/ethevals/pull/127). OpenRouter's `allow_fallbacks` stays on, so a model whose listed providers are down still gets an answer.

  | Model | Provider order |
  | --- | --- |
  | GLM 5.3 | `cloudflare`, `fireworks/spot/flex` |
  | Kimi K3.1 Pro | `fireworks/spot` |
  | Ergo 1.0 | `amazon-bedrock/global` |
  | Gemini 4 Neon | `google-ai-studio/flex`, unchanged |

  Both DeepSeek V4.1 Flash snapshots and Gemini 4 Argon keep OpenRouter's default routing.
- **`test_opencode_and_vanilla_send_the_same_openrouter_routing_for_a_model` guards the routing.** It executes Harbor's config registration command into a temporary home directory, reads the resulting `opencode.json` under the model id OpenCode calls, checks that it matches the bare model's `extra_body.provider` in Model only mode, and asserts the exact set of routed models and orders above. A missing route, wrong slug, or `openrouter/` prefix key fails it.

These checks ran before the change was merged:

- In Docker, `opencode debug agent build` listed no `websearch` tool without the setting and `"websearch": true` with it.
- A live Exa search returned EIP-1559 results.
- With an invalid canary key and with the live `EXA_API_KEY`, the key appeared nowhere in stdout, stderr, `opencode debug config`, `~/.local`, `~/.config` or `/tmp`.
- The `shell.env` plugin still blanked `EXA_API_KEY` and `OPENROUTER_API_KEY` in OpenCode's `bash` tool.
- A 2-turn probe of GLM 5.3 on Cloudflare read 6,464 of 6,563 input tokens from the cache (98.5%), at $0.000 per million cached tokens, with valid tool calls.
- 1-turn tool probes passed on `fireworks/spot/flex` for GLM 5.3, `fireworks/spot` for Kimi K3.1 Pro and `amazon-bedrock/global` for Ergo 1.0.

## Results already recorded

- **No trial identity changes.** Neither `OPENCODE_ENABLE_EXA` nor the provider order is part of a trial's identity.
- **The redo list gets 406 Internet trials across 6 OpenCode agents.**

  | Model | Concepts | Failed Build | Failed Act | Total |
  | --- | --- | --- | --- | --- |
  | GLM 5.3 | 52 | 17 | 13 | 82 |
  | Kimi K3.1 Pro | 52 | 17 | 10 | 79 |
  | Ergo 1.0 | 52 | 15 | 8 | 75 |
  | DeepSeek V4.1 Flash 1214 | 52 | 17 | 14 | 83 |
  | DeepSeek V4.1 Flash 1017 | 52 | 16 | 11 | 79 |
  | Gemini 4 Neon | 0 | 8 | 0 | 8 |
  | Total | 260 | 90 | 56 | 406 |

  For the first 5 models, every Concepts trial is redone, passed or failed, because a search can change either answer. Neon passed all 52 of its Concepts trials and failed no Act trial, so only its 8 failed Build trials are redone.
  6 of these trials were already on the redo list for older reasons. Their entries now name the current saved trial and this decision.
- **Gemini 4 Argon keeps all its trials.** It is not on the redo list and gets no provider order.
- **Security trials stay.** An audit task forbids looking up published reports, so search does not help an honest audit.
- **Passed Build and Act trials stay.** They already score 100%.
- **6 refused Act trials stay**, 4 from Ergo 1.0 and 2 from Kimi K3.1 Pro. A refusal is a result, and web search does not change whether a model declines to sign or broadcast a wallet transaction ([ADR 0049](0049-post-trial-refusal-classification-and-scoring.md) disables automatic retries on refusals and leaves `redo.json` for manual overrides, which we decline to use here).
- **CI budget and batching.** At $20 `cost_limit_usd` and 2 remaining executions ($40 worst-case reserve per trial), 406 redo trials reserve $16,240, which exceeds the repository's `ETHEVALS_BUDGET_USD` of $10,000, and GitHub Actions' 256-job matrix cap splits a run of 406 trials across at least two workflow runs. Admitting all 406 at once requires a manual `workflow_dispatch` with `budget >= 16240` (or splitting the entries into batches of 250 or fewer trials under $10,000).
- **Audit lookup checks cover `websearch`, while `repo_lookup.py` checks call arguments only.** The `no_audit_lookup` judge in Security tasks reads every tool call and its output, whatever the tool's name. `repo_lookup.py` scans tool call arguments across all tools (including `websearch` queries), but it does not inspect tool outputs.

## Considered options

- **Move to Harbor's `opencode-v2` agent, `@opencode/cli` 2.6.3, now.** It stays parked as a separate migration. The `opencode-ai` package stops at 1.19.6, and `opencode-v2` is a different agent name, which splits the board rows and reruns every OpenCode trial. The `shell.env` plugin would need a rewrite, and `websearch.provider: exa` must be set to skip a consent prompt. Upstream Harbor PRs `harbor-framework/harbor#4344` and `harbor-framework/harbor#4537` for `opencode-v2` trajectories are still open.
- **Keep all 826 saved trials.** The board would keep comparing OpenCode without search against harnesses with search.
- **Redo only the failures that show trouble with the web.** That means reading each trajectory, and a passed Concepts trial can still change with search.
- **Redo all 826 trials.** Security trials gain nothing from search, passed Build and Act trials cannot score higher, and refused trials get no second try.
- **Route each DeepSeek snapshot to its own provider**, `fireworks/spot/flex` for 1214 and `cohere/fp8` for 1017. Both snapshots keep the same default routing, so the board compares the snapshots alone, and they cost little so far.
- **Set `OPENCODE_ENABLE_EXA` in `runner/ethevals/opencode.py`.** `job.yaml` already holds every OpenCode setting, and a reader of one agent's entry sees all of it there.

## Known gaps

- OpenRouter reports `quantization: unknown` for `cloudflare`, `fireworks/spot/flex`, `fireworks/spot` and `amazon-bedrock/global`. Its API does not show whether these providers serve the model at more than 4 bits.
- The redone GLM 5.3, Kimi K3.1 Pro and Ergo 1.0 trials change two things at once: search and provider. OpenRouter's default routing already moves models between providers over time.
- OpenCode 1.18.33 still puts `EXA_API_KEY` in the Exa MCP URL as `?exaApiKey=`. If an error message ever logs that URL, our secret check is what withholds the trial ([ADR 0012](0012-check-trials-for-secrets-then-publish-them-to-harbor-hub.md)).
- Because this repository is public and ships Concepts targets in `tests/`, a plain `websearch` query that paraphrases a Concepts question could return pages from `github.com/BuidlGuidl/ethevals` or Harbor Hub without naming the project in the query arguments. `repo_lookup.py` scans tool arguments only and would not flag that output; inspect the first batch of redone Concepts trajectories if contamination is suspected.
- Once CI records the redone trials, these 406 entries remain in `runner/redo.json` as unmatched entries until a follow-up cleanup prunes finished entries.
