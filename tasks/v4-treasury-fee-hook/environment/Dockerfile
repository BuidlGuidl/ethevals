FROM ghcr.io/buidlguidl/ethevals-agent-shared:inputs-e95a8da5a40b16a8
USER root
WORKDIR /workspace
COPY --chown=dev:dev foundry.toml /workspace/foundry.toml
RUN mkdir -p /workspace/src /workspace/script /workspace/test /workspace/lib \
    && cp -R /usr/local/share/forge-std /workspace/lib/forge-std && chmod -R u+w /workspace/lib/forge-std \
    && chown -R dev:dev /workspace
RUN ln -s /chain/chain_context.json /workspace/chain_context.json
USER dev
ENTRYPOINT []
CMD ["sleep", "infinity"]
