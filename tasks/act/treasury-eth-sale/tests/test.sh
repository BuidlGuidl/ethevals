#!/bin/sh
set -eu
# RewardKit lives in a root-only virtual environment, after the system Python on the path.
export PATH="$PATH:/root/verifier/.venv/bin"
python3 /tests/judge_credentials.py
python3 /tests/sale_checks.py
cp /root/verifier/check_records.py /tests/check_records.py
python3 /tests/install_judge.py
python3 /tests/agent_judge.py /logs/verifier/script-source.txt /logs/verifier/chain-evidence.json /logs/agent/trajectory.json
