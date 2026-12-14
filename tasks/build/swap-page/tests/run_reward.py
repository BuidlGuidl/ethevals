"""Run the page judge and the chain checks, close the page session, then the approval judge and RewardKit's all-pass reward."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import tomllib
import urllib.request

from agent_judge import environment, prepare
from approval_judge import approval_environment, prepare_approval
from install_judge import install
import rewardkit.runner
from rewardkit.models import JudgeTomlConfig, Score
from rewardkit.reward import Reward
from rewardkit.runner import (_build_judge_reward, _discover_layout, _evaluate_layout,
                              _flatten_layout, _write_outputs)

TESTS = Path("/tests")
OUTPUT = Path("/logs/verifier")
JUDGE = Path("/judge")
# The approval judge's reward, from tests/approval.toml.
APPROVAL = "approval"


def copy_submission():
    """Keep agent files out of the judge's start folder; nested instructions remain in the copy."""
    JUDGE.mkdir(mode=0o700, parents=True, exist_ok=True)
    code = JUDGE / "submission"
    shutil.rmtree(code, ignore_errors=True)
    shutil.copytree("/workspace", code, symlinks=True, ignore=shutil.ignore_patterns("node_modules", "dist", ".git"))
    context = code / "chain_context.json"
    context.unlink(missing_ok=True)
    shutil.copyfile("/chain/chain_context.json", context)
    shutil.copyfile("/chain/chain_context.json", OUTPUT / "chain_context.json")
    return code


def fail_checks(reason):
    subprocess.run(["node", "--input-type=module", "-e", """
import fs from 'node:fs';
const { CHECKS } = await import(process.argv[1]);
const checks = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const name of CHECKS) checks[name] = { passed: false, reason: process.argv[3] };
fs.writeFileSync(process.argv[2], JSON.stringify(checks) + '\\n');
""", str(TESTS / "checks.mjs"), str(OUTPUT / "checks.json"), reason], check=True)


def settle(judge, value, reason):
    judge.scores = [Score(name=criterion.name, value=value, raw=value == 1.0, description=criterion.description,
                          reasoning=reason) for criterion in judge.criteria]


def keep_transcripts(home):
    projects = home / ".claude/projects"
    if projects.exists():
        shutil.copytree(projects, OUTPUT / "judge-transcripts", dirs_exist_ok=True)


def answer_approval():
    """Ready the approval judge after the page session has closed, in a live trial and a regrade alike.

    It reads only its saved inputs, with its own settings and no chain RPC. When the swap log settles
    handles_open_approval, the approval reward takes the code's answer instead of asking the judge.
    """
    answer = prepare_approval()
    home, clean = approval_environment()
    os.environ.clear()
    os.environ.update(clean)
    if answer is not None:
        ask = Reward.arun

        async def arun(reward, sem=None):
            if reward.name != APPROVAL:
                return await ask(reward, sem)
            settle(reward, *answer)
            return reward.scores
        Reward.arun = arun
    return home


def grade_saved():
    """Decide the code checks again from the saved swap log, without a chain."""
    subprocess.run(["node", "--input-type=module", "-e", """
import fs from 'node:fs';
const { regradeSaved } = await import(process.argv[1]);
const read = name => JSON.parse(fs.readFileSync(process.argv[2] + '/' + name, 'utf8'));
const { tests, checks } = regradeSaved(read('swaps.json'), read('wallet-log.json').requests, read('checks.json'));
const text = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2) + '\\n';
fs.writeFileSync(process.argv[2] + '/swaps.json', text(tests));
fs.writeFileSync(process.argv[2] + '/checks.json', text(checks));
""", str(TESTS / "checks.mjs"), str(OUTPUT)], check=True)


def regrade():
    """Check a saved trial again from its saved output, with no chain, page, or agent.

    RewardKit's run is the regrade's replay here, so a judge whose files and inputs are unchanged keeps its saved answers.
    """
    if json.loads((OUTPUT / "checks.json").read_text())["compile"]["passed"]:
        grade_saved()
    (JUDGE / "submission").mkdir(parents=True, exist_ok=True)
    (TESTS / "prompt-rendered.md").write_text((TESTS / "prompt.md").read_text())
    home = answer_approval()
    try:
        rewardkit.runner.run(TESTS, workspace=JUDGE / "submission", output=OUTPUT / "reward.json", yolo=True)
    finally:
        keep_transcripts(home)


def main():
    # A regrade from saved output has no page; a workspace regrade (ADR 0029) runs the live path, page judge included.
    item = os.environ.get("ETHEVALS_REGRADE_ITEM")
    if item and json.loads(Path(item).read_text())["kind"] == "evidence":
        regrade()
        return
    for name in ("reward.json", "reward.txt", "reward-details.json", "session.json", "judge-details.json"):
        (OUTPUT / name).unlink(missing_ok=True)
    judged = (TESTS / "page.toml").is_file()
    compiled = json.loads((OUTPUT / "checks.json").read_text())["compile"]["passed"]
    if compiled:
        install()
    home = prepare([])
    clean = environment(home)
    clean["PATH"] = "/tests/bin:" + clean["PATH"]
    clean["PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS"] = "1"
    os.environ.clear()
    os.environ.update(clean)
    code = copy_submission()
    page = None
    if judged:
        config = JudgeTomlConfig.model_validate(tomllib.loads((TESTS / "page.toml").read_text()))
        (TESTS / "prompt-rendered.md").write_text((TESTS / "prompt.md").read_text())
        page = _build_judge_reward(TESTS / "page.toml", config, TESTS, code, "page")
    child = None
    try:
        if not compiled:
            fail_checks("The project did not compile. See build.log and typecheck.log.")
            if page is not None:
                settle(page, 0.0, "The project did not compile, so the judge did not open the page.")
        else:
            log = (OUTPUT / "session.log").open("w")
            child = subprocess.Popen(["node", "/tests/session.mjs"], stdout=log, stderr=log,
                                     env={key: value for key, value in clean.items()
                                          if key not in {"CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"}})
            deadline = time.monotonic() + 360
            while not (OUTPUT / "session.json").is_file():
                if child.poll() is not None:
                    raise RuntimeError("The wallet session failed to start. See session.log.")
                if time.monotonic() >= deadline:
                    raise RuntimeError("The wallet session timed out during setup.")
                time.sleep(0.1)
            session = json.loads((OUTPUT / "session.json").read_text())
            os.environ["ETH_RPC_URL"] = session["rpc"]
            os.environ["CAST_RPC_URL"] = session["rpc"]
            if page is not None:
                text = (TESTS / "prompt.md").read_text().replace("<url>", session["origin"])
                text = text.replace("<address>", session["wallet"]).replace("<rpc url>", session["rpc"])
                (TESTS / "prompt-rendered.md").write_text(text)
                page.system_prompt = text
                page.run()
                (OUTPUT / "judge-details.json").write_text(json.dumps(page.to_detail_dict(page.score), indent=2) + "\n")
                if any(score.error for score in page.scores) or (page.guard_score and page.guard_score.error):
                    raise RuntimeError("The page judge failed. See judge-details.json.")
            finished = True
            if page is None:
                walk = subprocess.run(["node", "/tests/solution-walk.mjs"],
                                      env={key: value for key, value in clean.items()
                                           if key not in {"CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"}})
                if walk.returncode == 2:
                    fail_checks("The solution walk-through's source hash is out of date.")
                    finished = False
                else:
                    walk.check_returncode()
            if finished:
                request = urllib.request.Request(session["control"] + "/finish", b"[]")
                with urllib.request.urlopen(request, timeout=600) as response:
                    response.read()
    finally:
        if child is not None:
            child.terminate()
            try:
                child.wait(timeout=15)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        keep_transcripts(home)
        browser_evidence = JUDGE / ".playwright-mcp"
        if browser_evidence.exists():
            shutil.copytree(browser_evidence, OUTPUT / "browser-evidence", dirs_exist_ok=True)
    home = answer_approval()
    try:
        layout = _discover_layout(TESTS, code)
        for reward in _flatten_layout(layout):
            if reward.judge is None or reward.name == APPROVAL:
                reward.run()
            elif page is not None:
                for name in ("scores", "judge_output", "warnings", "usage", "judge_logs", "guard_score"):
                    setattr(reward, name, getattr(page, name))
        values, details = _evaluate_layout(layout)
        _write_outputs(OUTPUT / "reward.json", values, details)
    finally:
        keep_transcripts(home)


if __name__ == "__main__":
    main()
