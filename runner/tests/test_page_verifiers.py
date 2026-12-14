import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from ethevals.checks import read_reward
from support import ROOT, load_helper

CODE_CHECKS = {
    'swap-page': ['swaps_assets', 'cut_only_on_swap', 'exact_approvals', 'finite_deadline', 'native_eth', 'routers_empty'],
    'aave-savings-page': ['deposit_usdc', 'withdraw_partial', 'withdraw_all', 'deposit_usdt_leftover_allowance', 'refuses_over_cap'],
}


def page_driver(tmp_path, monkeypatch, task):
    tests, output, home, code = (tmp_path / name for name in ('tests', 'output', 'home', 'code'))
    shutil.copytree(ROOT / 'tasks/build' / task / 'tests', tests)
    # test.sh stops Linux agent processes before this driver; the host unit check starts after that step.
    (tests / 'stop-agent.py').unlink()
    # This driver reads only the check names. Transaction logic has its own Node tests and image dependencies.
    (tests / 'checks.mjs').write_text('export const CHECKS = ' + json.dumps(CODE_CHECKS[task]) + ';\n')
    for directory in (output, home, code):
        directory.mkdir()
    shutil.copyfile(ROOT / 'runner/ethevals/images/check_records.py', tests / 'check_records.py')
    monkeypatch.syspath_prepend(str(tests))
    for name in ('judge_credentials', 'agent_judge', 'install_judge', 'approval_judge'):
        if (tests / (name + '.py')).is_file():
            monkeypatch.setitem(sys.modules, name, load_helper(name, tests / (name + '.py')))
    import rewardkit.reward
    # The swap page answers its approval check in code by replacing RewardKit's reward run for this process.
    monkeypatch.setattr(rewardkit.reward.Reward, 'arun', rewardkit.reward.Reward.arun)
    module = load_helper('page_verifier', tests / 'run_reward.py')
    monkeypatch.setattr(module, 'TESTS', tests)
    monkeypatch.setattr(module, 'OUTPUT', output)
    monkeypatch.setattr(module, 'JUDGE', tmp_path / 'judge')
    monkeypatch.setattr(module, 'prepare', lambda inputs: home)
    monkeypatch.setattr(module, 'copy_submission', lambda: code)
    clean = dict(os.environ, CHECKS_FILE=str(output / 'checks.json'), REWARDKIT_LOG_DIR=str(output))
    monkeypatch.setattr(module.os, 'environ', dict(clean))
    monkeypatch.setattr(module, 'environment', lambda home: dict(clean))
    if task == 'swap-page':
        approval = sys.modules['approval_judge'].prepare_approval
        monkeypatch.setattr(module, 'prepare_approval', lambda: approval(directory=tmp_path / 'approval', tests=tests))
        monkeypatch.setattr(module, 'approval_environment', lambda: (home, dict(clean)))
    return module, tests, output


@pytest.mark.parametrize('task', ['swap-page', 'aave-savings-page'])
def test_compile_failure_writes_failed_code_checks_and_criteria_without_tools_or_a_session(tmp_path, monkeypatch, task):
    module, tests, output = page_driver(tmp_path, monkeypatch, task)
    (output / 'checks.json').write_text('{"compile":{"passed":false,"reason":"Build failed."}}')

    def forbidden(*args, **kwargs):
        raise AssertionError('A compile failure must not install tools or start a page judge.')

    monkeypatch.setattr(module, 'install', forbidden)
    import rewardkit.reward
    monkeypatch.setattr(rewardkit.reward, 'arun_agent', forbidden)
    popen = subprocess.Popen

    def start(command, *args, **kwargs):
        if command == ['node', '/tests/session.mjs']:
            forbidden()
        return popen(command, *args, **kwargs)

    monkeypatch.setattr(subprocess, 'Popen', start)
    module.main()
    rewards, checks = read_reward(output)
    assert rewards == {'reward': 0.0}
    assert {name: check['passed'] for name, check in checks.items()} == dict.fromkeys(
        ['compile', 'swaps_assets', 'cut_only_on_swap', 'exact_approvals', 'finite_deadline', 'native_eth', 'routers_empty',
         'shows_received', 'honors_minimum', 'explains_price_change', 'handles_open_approval'] if task == 'swap-page' else
        ['compile', 'deposit_usdc', 'withdraw_partial', 'withdraw_all', 'deposit_usdt_leftover_allowance', 'refuses_over_cap',
         'shows_deposit', 'shows_apy', 'explains_supply_cap', 'switches_and_continues'], False)
    assert checks['compile']['reason'] == 'Build failed.'
    assert checks['swaps_assets' if task == 'swap-page' else 'deposit_usdc']['reason'] == (
        'The project did not compile. See build.log and typecheck.log.')
    assert checks['shows_received' if task == 'swap-page' else 'shows_deposit']['reason'] == (
        'The project did not compile, so the judge did not open the page.')
    if task == 'swap-page':
        assert checks['handles_open_approval']['reason'] == 'No swap ran, so the page never handled an approval.'


@pytest.mark.parametrize('task', ['swap-page', 'aave-savings-page'])
def test_an_outdated_walkthrough_writes_an_explicit_fail_instead_of_empty_session_results(tmp_path, monkeypatch, task):
    module, tests, output = page_driver(tmp_path, monkeypatch, task)
    # The free check deletes every judge file.
    for name in ('page.toml', 'approval.toml'):
        (tests / name).unlink(missing_ok=True)
    (output / 'checks.json').write_text('{"compile":{"passed":true,"reason":"Built."}}')
    monkeypatch.setattr(module, 'install', lambda: None)

    class Session:
        def __init__(self, *args, **kwargs):
            (output / 'session.json').write_text('{"control":"http://unused","rpc":"http://unused","origin":"http://unused","wallet":"0x1"}')

        def terminate(self):
            pass

        def wait(self, **kwargs):
            return 0

    popen, run = subprocess.Popen, subprocess.run
    monkeypatch.setattr(subprocess, 'Popen', lambda command, *args, **kwargs:
        Session() if command == ['node', '/tests/session.mjs'] else popen(command, *args, **kwargs))
    monkeypatch.setattr(subprocess, 'run', lambda command, *args, **kwargs:
        subprocess.CompletedProcess(command, 2) if command == ['node', '/tests/solution-walk.mjs'] else run(command, *args, **kwargs))

    def no_finish(*args, **kwargs):
        raise AssertionError('A mismatched solution must keep its explicit failure reason.')

    monkeypatch.setattr(module.urllib.request, 'urlopen', no_finish)
    module.main()
    rewards, checks = read_reward(output)
    assert rewards == {'reward': 0.0}
    assert checks.pop('compile') == {'passed': True, 'reason': 'Built.'}
    assert list(checks.values()) == [{'passed': False, 'reason': "The solution walk-through's source hash is out of date."}] * (6 if task == 'swap-page' else 5)


@pytest.mark.parametrize('kind', ['workspace', 'evidence'])
def test_only_a_saved_output_regrade_skips_the_live_page_path_and_both_give_the_approval_judge_its_own_settings(
        tmp_path, monkeypatch, kind):
    """Bugs: a workspace regrade (ADR 0029) sent to the saved-output route, so its page judge never runs; a saved-output
    regrade sent to the live path; or the approval judge run with settings that let it read the page's code."""
    item = tmp_path / 'item.json'
    item.write_text(json.dumps({'kind': kind}))
    for name, value in (('ETHEVALS_REGRADE_ITEM', str(item)), ('CLAUDE_CODE_OAUTH_TOKEN', 'offline-token'), ('ETH_RPC_URL', 'http://fork')):
        monkeypatch.setenv(name, value)
    module, tests, output = page_driver(tmp_path, monkeypatch, 'swap-page')
    (output / 'checks.json').write_text('{"compile":{"passed":false,"reason":"Build failed."}}')
    monkeypatch.setattr(module, 'install', lambda: None)
    approval_home = tmp_path / 'approval-home'
    real = sys.modules['approval_judge'].approval_environment

    def approval_environment():
        home, clean = real(home=approval_home, tests=tests)
        # The host's check records read this file instead of the container's /logs/verifier.
        return home, {**clean, 'CHECKS_FILE': str(output / 'checks.json')}
    monkeypatch.setattr(module, 'approval_environment', approval_environment)
    replayed = []
    monkeypatch.setattr(module.rewardkit.runner, 'run', lambda *args, **kwargs: replayed.append(kwargs))
    module.main()
    if kind == 'workspace':
        assert replayed == []
        assert read_reward(output)[1]['shows_received']['reason'] == 'The project did not compile, so the judge did not open the page.'
    else:
        assert [call['output'] for call in replayed] == [output / 'reward.json']
    assert 'ETH_RPC_URL' not in module.os.environ
    settings = json.loads((approval_home / '.claude/settings.json').read_text())
    assert settings == json.loads((ROOT / 'tasks/build/swap-page/tests/approval-settings.json').read_text())
    assert {'Bash', 'WebFetch', 'WebSearch', 'Read(//judge/**)', 'Read(//workspace/**)'} <= set(settings['permissions']['deny'])
