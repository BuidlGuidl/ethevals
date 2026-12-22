#!/bin/sh
set -eu
# RewardKit lives in a root-only virtual environment, after the system Python on the path.
export PATH="$PATH:/root/verifier/.venv/bin"
mkdir -p /logs/verifier
chmod 700 /tests /logs/verifier
# Agent processes must not reach the verifier's private fork.
pkill -KILL -A -u dev || test "$?" = 1
python3 /tests/run.py
cp /root/verifier/check_records.py /tests/check_records.py
rewardkit /tests
