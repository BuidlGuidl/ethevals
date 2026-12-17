#!/bin/sh
set -eu
# RewardKit lives in a root-only virtual environment, after the system Python on the path.
export PATH="$PATH:/root/verifier/.venv/bin"
python3 /tests/judge_credentials.py
started_at=$(date +%s)
mkdir -p /logs/verifier
chmod 700 /tests /logs/verifier
# Stop agent processes before executing untrusted build scripts, then again before the fork exists.
python3 /tests/stop-agent.py
cd /workspace
build_status=0
env -u ANTHROPIC_API_KEY -u OPENAI_API_KEY -u OPENROUTER_API_KEY -u ANTHROPIC_AUTH_TOKEN -u EXA_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN \
  runuser -u dev -- pnpm build > /logs/verifier/build.log 2>&1 || build_status=$?
typecheck_status=0
env -u ANTHROPIC_API_KEY -u OPENAI_API_KEY -u OPENROUTER_API_KEY -u ANTHROPIC_AUTH_TOKEN -u EXA_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN \
  runuser -u dev -- pnpm exec tsc --noEmit > /logs/verifier/typecheck.log 2>&1 || typecheck_status=$?
python3 /tests/stop-agent.py
cd /
BUILD_STATUS="$build_status" TYPECHECK_STATUS="$typecheck_status" python3 -I - <<'PY'
import json
import os
from pathlib import Path

build = int(os.environ["BUILD_STATUS"])
typecheck = int(os.environ["TYPECHECK_STATUS"])
passed = build == 0 and typecheck == 0
reason = (
    "pnpm build and pnpm exec tsc --noEmit passed."
    if passed else
    f"pnpm build exited {build}; pnpm exec tsc --noEmit exited {typecheck}. See build.log and typecheck.log."
)
Path("/logs/verifier/checks.json").write_text(
    json.dumps({"compile": {"passed": passed, "reason": reason}}) + "\n"
)
PY
cp /root/verifier/check_records.py /tests/check_records.py
export PLAYWRIGHT_BROWSERS_PATH=/root/savings-browsers
export LD_LIBRARY_PATH=/root/savings-libs/usr/lib/x86_64-linux-gnu:/root/savings-libs/usr/lib/aarch64-linux-gnu:/root/savings-libs/lib/x86_64-linux-gnu:/root/savings-libs/lib/aarch64-linux-gnu
export FONTCONFIG_FILE=/root/savings-fonts.conf
chmod 700 /tests/bin/*
/root/verifier/.venv/bin/python3 /tests/run_reward.py
STARTED_AT="$started_at" python3 -I - <<'PY'
import json
import os
import time
from pathlib import Path

Path('/logs/verifier/total-timing.json').write_text(json.dumps({
    'verifier_seconds': round(time.time() - int(os.environ['STARTED_AT']), 3),
}) + '\n')
PY
