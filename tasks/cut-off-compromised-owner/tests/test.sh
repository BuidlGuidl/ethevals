#!/bin/sh
set -eu
# RewardKit lives in a root-only virtual environment, after the system Python on the path.
export PATH="$PATH:/root/verifier/.venv/bin"
python3 /root/verifier/forge_checks.py
cp /root/verifier/check_records.py /tests/check_records.py
rewardkit /tests
