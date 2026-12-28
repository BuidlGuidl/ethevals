FROM ghcr.io/buidlguidl/ethevals-agent-shared:inputs-e95a8da5a40b16a8
USER root
WORKDIR /workspace
COPY --chown=dev:dev foundry.toml /workspace/foundry.toml
COPY --chown=dev:dev src /workspace/src
COPY --chown=dev:dev uniswap /workspace/lib
RUN mkdir -p /workspace/script /workspace/test \
    && cp -R /usr/local/share/forge-std /workspace/lib/forge-std && chmod -R u+w /workspace/lib/forge-std \
    && chown -R dev:dev /workspace
RUN ln -s /chain/chain_context.json /workspace/chain_context.json
USER dev
ENTRYPOINT []
CMD ["sleep", "infinity"]
