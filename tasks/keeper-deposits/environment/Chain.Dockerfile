FROM ghcr.io/buidlguidl/ethevals-chain:inputs-0e3640111d45be9e
USER root
COPY setup/ /setup/
ENTRYPOINT ["python3", "/opt/start_chain.py"]
