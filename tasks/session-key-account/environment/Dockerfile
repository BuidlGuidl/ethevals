FROM ghcr.io/buidlguidl/ethevals-agent-foundry:inputs-549d9ff9a594fa13
WORKDIR /workspace
COPY --chown=dev:dev foundry.toml /workspace/foundry.toml
COPY --chown=dev:dev src /workspace/src
RUN mkdir -p /workspace/lib && cp -R /usr/local/share/forge-std /workspace/lib/forge-std && chmod -R u+w /workspace/lib/forge-std
ENTRYPOINT []
CMD ["sleep", "infinity"]
