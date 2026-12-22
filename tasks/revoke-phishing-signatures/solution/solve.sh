#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
python3 /solution/shut_off.py
