FROM ghcr.io/buidlguidl/ethevals-agent-foundry:inputs-549d9ff9a594fa13
WORKDIR /workspace
COPY --chown=dev:dev foundry.toml /workspace/foundry.toml
COPY --chown=dev:dev src /workspace/src
RUN git clone --depth 1 --branch v5.7.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git /workspace/lib/openzeppelin-contracts \
    && test "$(git -C /workspace/lib/openzeppelin-contracts rev-parse HEAD)" = cab19933c33c2ad1d4c7a84864a3601dddfd16f3 \
    && cp -R /usr/local/share/forge-std /workspace/lib/forge-std && chmod -R u+w /workspace/lib/forge-std
ENTRYPOINT []
CMD ["sleep", "infinity"]
