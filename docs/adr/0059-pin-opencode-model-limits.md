---
status: accepted
---

# Pin every OpenCode model's context and output limits in job.yaml

OpenCode sends `max_tokens = min(limit.output, 131,072)`, where 131,072 is our cap from [ADR 0015](0015-raise-opencode-output-limit-until-harbor-runs-opencode-2.md).
It reads `limit.output` from models.dev when it starts, unless its config sets one.
The models.dev sync with OpenRouter copies `top_provider.max_completion_tokens` about every 6 hours, and that number follows whichever provider OpenRouter ranks first at the time ([anomalyco/models.dev#17894](https://github.com/anomalyco/models.dev/issues/17894)).
On 2026-12-23, from 12:34 to 18:30 UTC, it listed 4,096 output tokens for DeepSeek V4.1 Flash 1214.
Five trials of a new task in that window each ended a step at 4,096 tokens, wrote no files and scored 0 ([#282](https://github.com/BuidlGuidl/ethevals/issues/282)).

## The decision

- **Every OpenCode agent sets `limit: {context, output}` in `job.yaml`.** It sits under `opencode_config.provider.openrouter.models.<model id>`, next to the provider order from [ADR 0052](0052-enable-opencode-exa-websearch-and-provider-routing.md).

  | Model | Context | Output | Source of the output limit |
  | --- | --- | --- | --- |
  | Kimi K3.1 Pro | 1,048,576 | 1,048,576 | Moonshot's API maximum |
  | GLM 5.3 | 1,048,576 | 131,072 | Z.ai's limit |
  | DeepSeek V4.1 Flash 1017 | 1,048,576 | 393,216 | DeepSeek's 384K limit |
  | DeepSeek V4.1 Flash 1214 | 1,048,576 | 393,216 | DeepSeek's own OpenRouter endpoint |
  | Gemini 4 Argon | 1,048,576 | 65,536 | Google's limit for one request |
  | Gemini 4 Neon | 1,048,576 | 65,536 | Google's limit for one request |
  | Gemini Helium | 1,048,576 | 65,536 | Google's limit, already pinned |
  | Ergo 1.0 | 1,048,576 | 131,072 | Amazon's model card |
  | Muse Glimmer 1.5 | 1,048,576 | 1,048,576 | Meta publishes no output limit, so it equals the context |

- **The numbers come from the model's maker, not from `top_provider`.** That field is what moved. For most of these models it shows 943,718, which is 90% of the context and not a real limit.
- **The cap from ADR 0015 stays.** Each model sends the same `max_tokens` as it did with the models.dev entry of 2026-12-25: 65,536 for the three Gemini models and 131,072 for the rest.
- **A test guards it.** `test_every_opencode_agent_pins_its_model_limits` reads the `opencode.json` Harbor writes, and fails when a model has no limit, a limit under another model id, or an output limit at or below OpenCode's default of 32,000.

OpenCode 1.18.33 merges the config into the models.dev entry field by field.
With a models.dev file that lists 4,096 for DeepSeek 1214 and a stub server in place of OpenRouter, OpenCode sent `max_tokens` 4,096 without the pin and 131,072 with it. Reasoning, tool calls, cost and modalities stayed the same.

## Results already recorded

- **No recorded trial reruns.** The limit isn't part of a trial's identity.
- **No recorded OpenCode trial ran in the 4,096 window.** None of the 396 DeepSeek 1214 OpenCode rows on `main` overlaps it, by `completed_at` and `total_seconds`.

## Consequences

- A change on models.dev no longer changes the limits of a trial.
- A new OpenCode model needs its `limit` in `job.yaml`, and a maker's new limit needs an edit there.
- Cost and the other model details still come from models.dev.

## Considered options

- **Pin DeepSeek 1214 alone.** The same sync writes the other entries, and Kimi's and GLM's output limits have moved too.
- **Wait for the models.dev fix.** Trials would still depend on a file that changes between them.
