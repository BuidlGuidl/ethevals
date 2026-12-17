FROM ghcr.io/buidlguidl/ethevals-chain:inputs-c0acf0346bdcad80
USER root
COPY setup/ /setup/
ENTRYPOINT ["python3", "/opt/start_chain.py"]
