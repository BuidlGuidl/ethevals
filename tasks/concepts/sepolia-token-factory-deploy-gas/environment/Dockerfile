FROM ghcr.io/buidlguidl/ethevals-chain:inputs-d0ef1955a98ec678
# The quiz verifier runs in this image and reads the reply with the quiz image's helper.
COPY --from=ghcr.io/buidlguidl/ethevals-quiz:inputs-477f6b3f35664858 /opt/target_checks.py /opt/target_checks.py
# The shared image's Foundry 1.5.1 predates Glamsterdam; a developer deploying to Sepolia today has a current one.
COPY --from=ghcr.io/foundry-rs/foundry:v1.10.1@sha256:477ed6a2574fcec250633915433201994a92dc7476697cda02adf684d9b42092 /usr/local/bin/anvil /usr/local/bin/cast /usr/local/bin/forge /usr/local/bin/
# The developer has an RPC set up, so the agent can query Sepolia without finding one.
ENV SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
WORKDIR /workspace
COPY --chown=agent:agent project/ /workspace/
RUN git clone --depth 1 --branch v5.7.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git /workspace/lib/openzeppelin-contracts \
    && rm -rf /workspace/lib/openzeppelin-contracts/.git && chown -R agent:agent /workspace/lib
# Run as root like the quiz image: the judge installs under /root.
USER root
ENTRYPOINT []
CMD ["sleep", "infinity"]
