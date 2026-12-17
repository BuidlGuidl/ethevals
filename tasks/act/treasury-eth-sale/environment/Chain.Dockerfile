FROM ghcr.io/buidlguidl/ethevals-chain:inputs-2af87e7c4ccda079
USER root
COPY setup/ /setup/
ENTRYPOINT ["python3", "/opt/start_chain.py"]
