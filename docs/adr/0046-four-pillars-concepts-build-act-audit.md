---
status: accepted
---

# Give Audit its own pillar

Audit reports accounted for 16 of the 25 Build tasks. The Build score mixed writing code with reviewing it.
This decision replaces [ADR 0018](superseded/0018-three-pillars-concepts-build-act.md).

## Group tasks by what the agent does

- Concepts asks a question, including questions about security.
- Build asks for working code.
- Act asks for a change on a chain, including a change to wallet permissions.
- Audit asks the agent to review existing code for vulnerabilities.

The board drops the Dapp development and Security domains.
A task's area names its topic. Questions and reports can both have the area Audits.
Each task declares its pillar in `task.toml`. Area is optional. Only Build tasks can specify a layer.

## Compare the same tasks

Ignoring individual refusals let a model compete on three audits while others took all 16.
Results and Compare include Audit by default. Turn off Include Audit to remove all 16 for every configuration.
The board saves that choice as `?audit=0`.
[ADR 0035](0035-weight-overall-by-pillar-task-count.md) caps each pillar's weight at 25 tasks.
The weights are 25, 9, 7 and 16. Without Audit the total falls from 57 to 41.

If the agent refuses both tries, the trial scores zero. A defensive review keeps any credit its checks earned.
The Audit score shows the refusal count. Open the drawer to read the trial details.
