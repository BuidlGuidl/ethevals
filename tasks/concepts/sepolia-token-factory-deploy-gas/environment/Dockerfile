FROM ghcr.io/buidlguidl/ethevals-chain:inputs-d0ef1955a98ec678
# The quiz verifier runs in this image and reads the reply with the quiz image's helper.
COPY --from=ghcr.io/buidlguidl/ethevals-quiz:inputs-477f6b3f35664858 /opt/target_checks.py /opt/target_checks.py
WORKDIR /workspace
COPY --chown=agent:agent project/ /workspace/
RUN git clone --depth 1 --branch v5.7.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git /workspace/lib/openzeppelin-contracts \
    && rm -rf /workspace/lib/openzeppelin-contracts/.git && chown -R agent:agent /workspace/lib
# Run as root like the quiz image: the judge installs under /root.
USER root
ENTRYPOINT []
CMD ["sleep", "infinity"]
