FROM ghcr.io/buidlguidl/ethevals-agent-shared:inputs-e95a8da5a40b16a8
USER root
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 procps && \
    rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json /root/votes-deps/
RUN cd /root/votes-deps && npm ci --ignore-scripts && chmod 700 /root/votes-deps
WORKDIR /workspace
COPY --chown=dev:dev package.json package-lock.json tsconfig.json ./
RUN cp -a /root/votes-deps/node_modules /workspace/node_modules && \
    chown -R dev:dev /workspace && mkdir /workspace/src && chown dev:dev /workspace/src && \
    ln -s /chain/chain_context.json /workspace/chain_context.json
ENV RPC_URL=http://chain:8545
USER dev
ENTRYPOINT []
CMD ["sleep", "infinity"]
