FROM ghcr.io/foundry-rs/foundry:v1.5.1@sha256:3a70bfa9bd2c732a767bb60d12c8770b40e8f9b6cca28efc4b12b1be81c7f28e AS foundry
FROM node:22-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d AS node
FROM python:3.13.7-slim-bookworm@sha256:adafcc17694d715c905b4c7bebd96907a1fd5cf183395f0ebc4d3428bd22d92d
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY --from=foundry /usr/local/bin/anvil /usr/local/bin/cast /usr/local/bin/forge /usr/local/bin/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack && \
    git init -q /usr/local/share/forge-std && \
    git -C /usr/local/share/forge-std fetch -q --depth 1 https://github.com/foundry-rs/forge-std.git 77041d2ce690e692d6e03cc812b57d1ddaa4d505 && \
    git -C /usr/local/share/forge-std checkout -q FETCH_HEAD && \
    rm -rf /usr/local/share/forge-std/.git && chmod -R a-w /usr/local/share/forge-std && \
    ln -s /usr/local/bin/python3 /usr/bin/python3 && \
    useradd --create-home dev && mkdir /workspace && chown dev:dev /workspace
RUN mkdir -p /tmp/compiler/src && \
    printf 'pragma solidity =0.8.30; contract Compiler {}\n' > /tmp/compiler/src/Compiler.sol && \
    forge build --root /tmp/compiler --use 0.8.30 && rm -rf /tmp/compiler && \
    python3 -m venv /root/verifier/.venv && \
    /root/verifier/.venv/bin/pip install --no-cache-dir harbor-rewardkit==0.2.3 && \
    mkdir /root/verifier/lib && cp -R /usr/local/share/forge-std /root/verifier/lib/forge-std
COPY forge_checks.py check_records.py verify-foundry.toml /root/verifier/
RUN chown -R root:root /root && chmod 700 /root /root/verifier
USER dev
RUN mkdir -p /tmp/compiler/src && \
    printf 'pragma solidity =0.8.30; contract Compiler {}\n' > /tmp/compiler/src/Compiler.sol && \
    forge build --root /tmp/compiler --use 0.8.30 && rm -rf /tmp/compiler
WORKDIR /workspace
