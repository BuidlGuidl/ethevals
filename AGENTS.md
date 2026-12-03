# ETH Evals

- Before writing project prose, read [GLOSSARY.md](GLOSSARY.md) for the vocabulary.
- Before changing vocabulary, agree on the change to [GLOSSARY.md](GLOSSARY.md).
- Before adding or changing a task, read [Add a task](docs/add-a-task.md).
- Before finding a new task, read [the meta doc](docs/dapp-dev-meta-doc.md).
- Before changing architecture or scoring contracts, read [the ADRs](docs/adr/) and [the runner reference](runner/README.md).
- Before changing scoring, result identity, or paid-run admission, record a new decision in [the ADRs](docs/adr/).
- Before running checks, read [Maintainer checks](runner/README.md#maintainer-checks) for commands and shared Docker limits.
- Before running paid trials, read [Plan and run](runner/README.md#plan-and-run) for spending intent and budget requirements.
- Before changing CI, recovery, or remote publication, read [CI and publication](runner/README.md#ci-and-publication).
- Before changing the board, read [the site README](site/README.md).
- Before adding a shared image input, list it in [BUILD_INPUTS](runner/ethevals/images/tag.py).
- Before adding a test tool, read [Verifiers](runner/README.md#verifiers).

## Runner and site tests

These rules cover `runner/tests` and the site's tests. Tests under `tasks/` grade agents and follow [Add a task](docs/add-a-task.md).

- Before adding a test, name the behavior it protects, the bug that turns it red, and why no existing test catches that bug. If an existing test covers the behavior, extend that test.
- Call the code the way its users do: a CLI command, a public function, a site loader. Write expected values by hand from the requirement.
- Mock real boundaries only: GitHub, Hugging Face, OpenRouter, Docker, the network, the clock. Our own functions run for real.
- Keep one subprocess test per CLI command. Every other CLI test runs in the test process: `in_process` in [support.py](runner/tests/support.py) takes the same command line.
- Give `parametrize` one case per branch or boundary.
- Tautological tests are harmful: a restated constant, an expected value computed the way the code computes it, an assertion on source text or a call count.
- Before deleting a test, break the code it guards and confirm another test goes red.
