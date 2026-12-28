# Anvil 1.5.1 hangs for good on parallel reads at a fork's past blocks (issue #266). foundry#17058 fixed it.
FROM ghcr.io/foundry-rs/foundry:v1.11.0@sha256:73cea6c040a2389ba81024b192450226be495638e390d3aa1a943c69b4d94610 AS foundry
FROM python:3.13.7-slim-bookworm@sha256:adafcc17694d715c905b4c7bebd96907a1fd5cf183395f0ebc4d3428bd22d92d AS tools
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq && rm -rf /var/lib/apt/lists/*
COPY --from=foundry /usr/local/bin/anvil /usr/local/bin/cast /usr/local/bin/forge /usr/local/bin/
RUN mkdir -p /tmp/compiler/src && \
    printf 'pragma solidity =0.8.30; contract Compiler {}\n' > /tmp/compiler/src/Compiler.sol && \
    forge build --root /tmp/compiler --use 0.8.30 && rm -rf /tmp/compiler
RUN mkdir -p /opt/solidity/lib && \
    git init /opt/solidity/lib/forge-std && \
    git -C /opt/solidity/lib/forge-std fetch --depth 1 https://github.com/foundry-rs/forge-std.git 77041d2ce690e692d6e03cc812b57d1ddaa4d505 && \
    git -C /opt/solidity/lib/forge-std checkout FETCH_HEAD && \
    rm -rf /opt/solidity/lib/forge-std/.git && chmod -R a-w /opt/solidity
COPY ChainSetup.sol /opt/solidity/lib/ChainSetup.sol
COPY rpc_filter.py /opt/rpc_filter.py
COPY rpc_methods.json /opt/rpc_methods.json
COPY setup-foundry.toml /opt/setup-foundry.toml
COPY start_chain.py /opt/start_chain.py
RUN ln -s /usr/local/bin/python3 /usr/bin/python3 && \
    useradd --create-home dev && mkdir /chain-setup && chown dev:dev /chain-setup
USER dev
WORKDIR /chain-setup
ENTRYPOINT ["python3", "/opt/rpc_filter.py"]

FROM tools AS default
