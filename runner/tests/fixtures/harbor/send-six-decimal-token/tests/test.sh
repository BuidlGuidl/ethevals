#!/bin/sh
set -eu
export PATH="$PATH:/root/verifier/.venv/bin"
python3 /root/verifier/forge_checks.py
cp /root/verifier/check_records.py /tests/check_records.py
rewardkit /tests
