---
status: superseded by ADR-0053
---

[ADR 0053](../0053-v2-task-taxonomy-and-flat-layout.md) keeps Build, Act and Security as the three Agent mode pillars, moves the questions to the Model only mode without a pillar, and replaces area and layer with topic and stack.

# Give Security its own pillar

Audit reports accounted for 16 of the 25 Build tasks. The Build score mixed writing code with reviewing it.
This decision replaces [ADR 0018](0018-three-pillars-concepts-build-act.md).

## Group tasks by what the agent does

- Concepts asks a question. The 13 security questions stay here.
- Build asks for working code.
- Act asks for a change on a chain. Revoking wallet permissions stays here.
- Security asks for hands-on security work. Its first 16 tasks are smart contract audits.
  Future tasks can ask for a defensive review of a frontend.

The 16 audits move to `tasks/security/` and keep their [task IDs](../0047-slug-task-identity.md).
The board retires Domain and its two values, Dapp development and Security.
A task's area names its topic. Questions and reports can both have the area Audits.
Each task declares its pillar in `task.toml`. Area is optional. Only Build tasks can specify a layer.

## Compare the same tasks

Ignoring individual refusals let a model compete on three audits while others took all 16.
Results and Compare include Security by default. Turn off Include Security to remove all 16 tasks for every configuration.
The board saves that choice as `?security=0` and drops the parameter when you turn Security back on.
[ADR 0035](../0035-weight-overall-by-pillar-task-count.md) caps each pillar's weight at 25 tasks.
The weights are 25, 9, 7 and 16. Without Security the total falls from 57 to 41.

A refused trial scores zero after one try, on every pillar, as [ADR 0049](../0049-post-trial-refusal-classification-and-scoring.md) decides. A defensive trial keeps any credit its checks earned.
The Security score shows refused trials out of scored trials. Every other score marks refused and defensive trials. Open the drawer to read the trial details.
