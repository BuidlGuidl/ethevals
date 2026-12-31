FROM ghcr.io/buidlguidl/ethevals-chain:inputs-cc93df7a94e8112d
USER root
COPY setup/ /setup/
ENTRYPOINT ["python3", "/opt/start_chain.py"]
