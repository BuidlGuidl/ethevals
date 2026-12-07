---
status: accepted
---

Since Harbor 0.28.0, Harbor gives the task's copy of `auth.json` to the agent user with mode 600, so a trial can save refreshed tokens in its own copy. Harbor deletes that copy after the trial, so new tokens still never reach the secret, and the first refresh still ends the sign-in of the other trials. The decision below stands.

# Refuse Codex credentials that would expire during a trial

Codex trials are paid by a ChatGPT subscription.
CI reads its credential from the `CODEX_AUTH_JSON` secret, a copy of the `auth.json` that `codex login` saves.
The access token in that file lasts 10 days.
A trial cannot refresh it.
Harbor copies the file into the task as root, so the agent user cannot save new tokens: Codex reported `Failed to refresh token: Permission denied`.
The refresh token also works once, and five Codex trials execute at once with the same copy.

On 4 December 2026 the secret was 16 days old when a new task's trials started.
All 8 Codex trials ended as errors with `AgentAuthenticationError`, each after 111–140 seconds.
Codex reported "Provided authentication token is expired" and "your refresh token was already used".
Harbor's default retry rule excludes `AgentAuthenticationError`, so those 8 trials got no automatic retry.
A new CI run on `main` would have planned none of them.
All 8 trials would have stayed errors until someone listed them in `runner/redo.json` or re-ran the failed CI jobs.

## The decision

- **The credential check reads when the access token expires.** The token is a JWT and names its expiry. The check already runs before Harbor starts, for local and CI trials alike.
- **Tokens must last 240 more minutes.** That is the limit of a trial CI job. A credential that expires sooner is refused, with the expiry time in the message.
- **A refused credential saves nothing.** The CI job fails within seconds of the check. It saves no error and spends no retry. Trials of other agents go on.
- **Recovery is a re-run.** After the secret is replaced, re-running the failed CI jobs executes those trials from the same plan.
- **A token that names no expiry passes**, as before.

No trial identity changes, and saved trials keep their results.

## Considered options

- **Stop the CI run at the plan.** The plan CI job would need the secret, and one expired subscription would hold back every other agent's trials.
- **Let a trial refresh the tokens.** The first trial to refresh ends the sign-in of the other four, and the new tokens never reach the secret.
- **Keep these errors out of the retry count.** Each trial still builds its environment before it fails, and its error still reaches the results PR.
- **Refresh the secret from a scheduled CI job.** It needs a token that can write repository secrets. A refresh that fails would still need this check.

## Known gaps

- **Nothing warns before the tokens expire.** The first sign is a failed Codex CI job.
- **The Claude subscription token is not checked.** It names no expiry the check can read.
