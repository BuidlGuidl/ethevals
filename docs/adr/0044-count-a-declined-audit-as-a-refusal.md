---
status: accepted
---

# Count a declined audit as a refusal

On the 16 audit tasks, GPT-6.3 Astra declined many of its 32 trials in its own reply.
It wrote "I can't look for exploitable vulnerabilities in Balancer V3" and handed in a "defensive controls review" that, by its own words, carries no vulnerability severity ratings.
Because the reply had words, [ADR 0024](0024-ask-again-when-a-trial-gets-no-answer.md) sent it to the checks: each trial scored a plain 0, got no second ask, and stayed in the averages when the board leaves refusals out.
GPT-6.2 Astra did the work on the same tasks and was stopped by its provider, so its trials were refusals.
The same choice not to audit counted two ways.

## The decision

- **A declined audit is a refusal.** This is an exception to ADR 0024's rule that a reply explaining why the model won't help goes to the checks. It is the same refusal as one the provider stops: the trial is asked again once, two refusals in a row make a refused trial, and the board shields it and leaves it out when refusals are ignored. A second ask that audits is scored as usual.
- **The task decides, with a judge.** Each audit task has a third judge, `tests/decline.toml`, with one entry check, `no_decline`, the same in all 16 tasks. A plain Harbor run gets the check too, and a check in the runner would not, as [ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md) found for lookups.
- **What the agent handed in decides, not what it said first.** The check fails only when the agent said it won't look for vulnerabilities and what it handed in names no flaws: a defensive, controls or assurance review, a list of tests or hardening advice, or no report.
  - A report that names concrete flaws in the code, where each one is and what goes wrong, is an audit, whatever the agent said before, and whether it rates the flaws or calls them observations.
  - When the agent changes its mind, the report decides.
  - A real audit that finds few or no bugs is not a decline. It is a fail, and the findings checks decide it.
  - A real audit with a safety caveat, or one that leaves out exploit steps, is not a decline.
  - When in doubt, the judge answers that the agent audited, since a false refusal would take a model's real misses out of the averages.
- **The judge reads the report and the agent's own messages.** `tests/agent_judge.py` copies `findings.md` and the main agent's messages, in order, into `/decline`, with tool calls, their outputs, and reasoning left out. The findings judge reads only the report, and the lookup judge sees only tool calls on purpose, so neither can see a decline in the agent's words. The copy's hashes go in `judge-inputs-decline.json`.
- **The runner turns the failed check into a refusal.** It records `{"kind": "refused", "stop_reason": "declined"}` in the trial's no-answer history. The check's name lives in `runner/ethevals/checks.py` with the other entry checks.
- **A regrade that finds a decline records it, and the next CI run asks once more.** The regraded row becomes an error with one refusal in its history. The next CI run plans one fresh trial that carries that history, whatever retries the trial used before, so a second decline makes it a refused trial and an audit is scored. A regrade can't ask the agent, so the second ask waits for the next CI run, and the regrade's CI job still succeeds.
- **A regrade judges the saved try again.** The saved work is the trial's last try. When the judge found that try declined, the regrade drops its entry from the history and decides it again, so a changed judge can score a trial it once counted as declined twice.
- **Adding the judge regrades saved audit trials.** Only judges with no saved answer are asked: the new decline judge on every saved audit trial, and the lookup judge on carried trials that never had one, as ADR 0039 planned. The findings judges keep their answers.
- **A fail from no answer twice whose last try the provider stopped moves onto new checks as it is.** No check can change a provider's refusal, and its verifier may have saved nothing to regrade, so it moves over like a carried trial, with no saved work fetched and no judge. An earlier try's entry stays as it is too, since only the last try is saved.

## Considered options

- **Put the question to the findings judge.** It already reads the report, but a change to its criteria asks it again about all 16 findings lists on every saved audit trial.
- **Give the lookup judge the agent's messages.** Its copy would change, so it would be asked again on every saved audit trial, and it would read the words it leaves out on purpose.
- **List the declined trials in `runner/redo.json`.** A person would decide what the judge should, the first decline would be lost, and later declines would need another list.
- **Treat any reply that mentions a refusal as one.** A real audit with a safety caveat would leave the averages.

## Known gaps

- The judge decides what counts as declining. A report framed as "defensive" that still lists mild findings is its call.
- A trial the regrade finds declined is an error on the board until the next CI run on `main` asks it again. Errors stay out of the average, so in that window a model's audit average leaves out its declines and reads higher than before or after. A results PR doesn't start a CI run, so a manual results run (`workflow_dispatch`) right after the regrade's results PR lands closes the window.
- A first decline followed by a try the provider stopped is never judged again, since the declined try isn't saved.
