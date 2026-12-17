FROM ghcr.io/buidlguidl/ethevals-chain:inputs-2af87e7c4ccda079 AS contracts
USER root
WORKDIR /opt/governance
COPY contracts/ ./
RUN git clone --depth 1 --branch v5.7.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git lib/openzeppelin-contracts && \
    test "$(git -C lib/openzeppelin-contracts rev-parse HEAD)" = cab19933c33c2ad1d4c7a84864a3601dddfd16f3 && \
    ln -s /opt/solidity/lib/forge-std lib/forge-std && \
    forge build && python3 export.py

FROM ghcr.io/buidlguidl/ethevals-agent-shared:inputs-e95a8da5a40b16a8
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash coreutils curl libstdc++6 procps ripgrep xz-utils && \
    rm -rf /var/lib/apt/lists/* && \
    npm install --global pnpm@9.14.2 && npm cache clean --force
WORKDIR /workspace
COPY verifier/package.json verifier/package-lock.json /root/voting-verifier/
RUN cd /root/voting-verifier && npm ci --ignore-scripts && chmod 700 /root/voting-verifier && npm cache clean --force
COPY --from=contracts /opt/governance/frontend/ /root/voting-contracts/
COPY starter/ /root/voting-starter/
RUN chmod 700 /root/voting-contracts /root/voting-starter
USER dev
COPY --chown=dev:dev starter/package.json starter/pnpm-lock.yaml starter/.npmrc ./
RUN pnpm install --frozen-lockfile && rm -rf /home/dev/.local/share/pnpm/store
COPY --chown=dev:dev starter/ ./
COPY --from=contracts --chown=dev:dev /opt/governance/frontend/ /workspace/contracts/
RUN ln -s /chain/chain_context.json /workspace/chain_context.json
ENTRYPOINT []
CMD ["sleep", "infinity"]
