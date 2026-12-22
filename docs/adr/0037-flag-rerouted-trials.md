---
status: accepted
---

# Flag rerouted trials

An agent or its provider can switch models in the middle of a trial without being asked.
Claude Code falls back from Fable 5.2 to Opus 4.8 when a safety classifier stops a Fable reply, and Opus finishes the trial.
Two saved Fable 5.2 trials did this: `build/audit-thena` trial 2 and `build/audit-the-compact` trial 1.
The board showed them as plain Fable 5.2 trials.

## The decision

- **A rerouted trial counts in the score.** A user of the agent gets the same switch, so the trial shows what that user would see. It gets no rerun, and the board has no switch to leave it out.
- **The results row records the other models.** `rerouted_to` lists every model other than the requested one that answered for the main agent, in order of first appearance. It is empty when the requested model answered throughout.
- **The list comes from Harbor's trajectory.** The runner reads `step.model_name` from the ATIF `agent/trajectory.json`. A step matches the requested model with or without its provider prefix, and as a dated snapshot of it, such as `claude-fable-5-2-20261101`.
- **Subagents and placeholders are left out.** Sidechain steps belong to helpers the agent may start on another model on purpose. Steps without a model call and placeholders such as `<synthetic>` name no model that answered.
- **The board flags what a reroute touched.** A score with rerouted trials gets a mark saying they count. The drawer says how many trials were rerouted, and the trial names the models that took over.
- **Rows stay on schema version 8.** The field is optional, so older rows read the same, and trial identity and the scoring rules do not change. The two saved trials above were stamped by hand from their published trajectories.

## Considered options

[ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md) replaced the refusal switch with Include Security.

- **Rerun a rerouted trial.** The agent could reroute again, and the rerun would hide what users of the agent get.
- **Fail the trial, or score it 0%.** Opus did real work toward the trial's checks, and the agent chose the switch, not the task.
- **Add a switch to leave rerouted trials out,** as the board does for refusals. Refusals end a trial with no answer to check. A rerouted trial has an answer, so there is nothing to leave out.
- **Read each agent's own logs,** such as Claude Code's fallback notice. Every agent would need its own reader, and Harbor already records the model on each step.

## Known gaps

- **Only Claude Code records the model per step.** In Harbor 0.24.0, the Codex and OpenCode agents write one model on every step, so a reroute there goes unseen. It shows up with no runner change once Harbor records the model each step used.
- **The bare-model runner writes the requested model on its single step.** `runner/ethevals/vanilla.py` does not opt into provider fallbacks today, so detecting a provider-side reroute there would require recording the response model in `vanilla.py`.
