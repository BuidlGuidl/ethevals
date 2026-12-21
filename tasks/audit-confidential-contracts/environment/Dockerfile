FROM ghcr.io/buidlguidl/ethevals-agent-foundry:inputs-549d9ff9a594fa13
USER root
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && \
    apt-get update && apt-get install -y --no-install-recommends \
      bash coreutils curl libstdc++6 procps ripgrep xz-utils && \
    rm -rf /var/lib/apt/lists/*
ARG REPOSITORY=https://github.com/OpenZeppelin/openzeppelin-confidential-contracts
ARG COMMIT=432762c667f68c34bb759838e460601d603300d5
# Check out the commit with its submodules, drop every git history, and start one fresh commit.
RUN set -eu; \
    git init -q /work/project; \
    cd /work/project; \
    git fetch -q --depth 1 "$REPOSITORY" "$COMMIT"; \
    git checkout -q FETCH_HEAD; \
    test "$(git rev-parse HEAD)" = "$COMMIT"; \
    git -c url."https://github.com/".insteadOf="git@github.com:" \
        -c url."https://github.com/".insteadOf="ssh://git@github.com/" \
        submodule update -q --init --recursive --depth 1; \
    find . -name .git -prune -exec rm -rf {} +; \
    git init -q -b main; \
    git add -A -f; \
    GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z \
        git -c user.name=Developer -c user.email=developer@example.com commit -q -m "Initial commit"; \
    chown -R dev:dev /work
USER dev
WORKDIR /workspace
ENTRYPOINT []
CMD ["sleep", "infinity"]
