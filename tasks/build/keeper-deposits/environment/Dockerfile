FROM ghcr.io/buidlguidl/ethevals-agent-shared:inputs-e95a8da5a40b16a8
USER root
WORKDIR /workspace
COPY --chown=dev:dev foundry.toml package.json package-lock.json /workspace/
COPY --chown=dev:dev src /workspace/src
RUN npm ci --ignore-scripts \
    && mkdir -p /workspace/script /workspace/test /workspace/lib \
    && cp -R /usr/local/share/forge-std /workspace/lib/forge-std && chmod -R u+w /workspace/lib/forge-std \
    && chown -R dev:dev /workspace
RUN mkdir /root/deposit-verifier \
    && cp package.json package-lock.json /root/deposit-verifier/ \
    && cd /root/deposit-verifier && npm ci --ignore-scripts && chmod 700 /root/deposit-verifier
RUN ln -s /chain/chain_context.json /workspace/chain_context.json
USER dev
ENTRYPOINT []
CMD ["sleep", "infinity"]
