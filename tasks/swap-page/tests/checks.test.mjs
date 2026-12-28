import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeSwap, gradeSession, feeCheck, finiteDeadline, regradeSaved } from './checks.mjs';
import { createSession } from './session.mjs';
import { swapTopics } from './chain.mjs';
import { TOKENS, PERMIT2, ROUTERS } from './lib.mjs';

const balances = () => Object.fromEntries(Object.keys(TOKENS).map(symbol => [symbol, 0n]));
const state = () => ({ ownerBalances: balances(), treasuryBalances: balances(), timestamp: 100n,
  erc20Allowances: [], permit2Allowances: [], routerBalances: [] });

const record = (input, output, mode = 'normal') => ({ input, output, mode, amount: '1', success: true, entered: true,
  flags: { fee: true, approvals: true, deadline: true, native: true, routers: true } });
const covered = () => [record('ETH', 'USDC'), record('USDC', 'ETH'), record('USDT', 'USDC'), record('USDT', 'USDC', 'seed'),
  { ...record('USDC', 'ETH', 'reject'), success: false, rejected: true },
  { ...record('USDC', 'ETH', 'race'), success: false, marketResult: { moved: true } }];
const decisions = records => Object.fromEntries(Object.entries(records).map(([name, check]) => [name, check.passed]));
const compile = { compile: { passed: true, reason: 'The project compiled.' } };

test('a covered session with a rejection and price race passes every record', () => {
  assert.deepEqual(decisions(gradeSession(covered(), [], compile)), { compile: true, swaps_assets: true,
    cut_only_on_swap: true, exact_approvals: true, finite_deadline: true, native_eth: true, routers_empty: true });
});

test('every normal or seeded swap must succeed, even when successful swaps cover every pair', () => {
  const tests = [...covered(), { ...record('ETH', 'USDC'), success: false }];
  assert.equal(gradeSession(tests, [], compile).swaps_assets.passed, false);
  assert.equal(gradeSession(covered(), [], compile).swaps_assets.passed, true);
});

test('an empty back-to-back duplicate announcement does not fail swaps_assets, but pre-mining wallet failures and real failed swaps still do', async () => {
  const duplicate = { ...record('ETH', 'USDC'), success: false, entered: false, start: 0, transactions: [],
    before: { block: 100n }, after: { block: 100n } };
  const minedReq = { method: 'eth_sendTransaction', time: 200, hash: '0x01' };
  const first = { ...record('ETH', 'USDC'), start: 0, transactions: [{ hash: '0x01', request: minedReq }],
    before: { block: 100n }, after: { block: 101n } };
  const rest = covered().slice(1);
  const readOnly = [{ method: 'eth_accounts', time: 100 }, { method: 'eth_chainId', time: 120 }, minedReq];
  const failedWrite = [...readOnly.slice(0, 2), { method: 'eth_sendTransaction', time: 150, error: 'Unknown sender' }, minedReq];
  const boundaryFailedWrite = [...readOnly.slice(0, 2), { method: 'eth_sendTransaction', time: 200, error: 'Unknown sender' }, minedReq];
  const signAttempt = [...readOnly.slice(0, 2), { method: 'eth_signTypedData_v4', time: 150 }, minedReq];
  const readError = [...readOnly.slice(0, 2), { method: 'wallet_switchEthereumChain', time: 150, error: 'Unknown chain' }, minedReq];
  assert.equal(gradeSession([duplicate, first, ...rest], readOnly, compile).swaps_assets.passed, true);
  // Pre-mining wallet failure followed by an identical successful retry must keep swaps_assets failed (legacy, boundary, and indexed logs).
  assert.equal(gradeSession([duplicate, first, ...rest], failedWrite, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([duplicate, first, ...rest], boundaryFailedWrite, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([duplicate, first, ...rest], signAttempt, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([duplicate, first, ...rest], readError, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([{ ...duplicate, requestStart: 2, requestEnd: 3 }, first, ...rest], failedWrite, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([{ ...duplicate, transactions: [{ request: { time: 150 } }] }, first, ...rest], readOnly, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([{ ...duplicate, after: { block: 101n } }, first, ...rest], readOnly, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([{ ...duplicate, amount: '2' }, first, ...rest], readOnly, compile).swaps_assets.passed, false);
  assert.equal(gradeSession([first, ...rest, duplicate], readOnly, compile).swaps_assets.passed, false);

  // Live session.mjs path: a back-to-back duplicate replaces in place only when no wallet write or error occurred.
  const baseline = { ...state(), block: 100n };
  const wallet = { requests: [], transactions: [] };
  const reader = { state: async () => ({ ...baseline }), transactions: async () => [] };
  const session = createSession({ reader, wallet, baseline, treasury: '0x0000000000000000000000000000000000000001' });
  await session.beginTest(['ETH', 'USDC', '1', 'normal']);
  wallet.requests.push({ method: 'eth_chainId', time: 100 });
  await session.beginTest(['ETH', 'USDC', '1', 'normal']);
  assert.equal(session.tests.length, 0);
  // Pre-mining wallet failure before a repeated announcement must flush the failed attempt into session.tests.
  wallet.requests.push({ method: 'eth_sendTransaction', params: [{ from: '0x0000000000000000000000000000000000000002', to: ROUTER, data: '0x' }],
    time: 150, error: 'Unknown sender' });
  await session.beginTest(['ETH', 'USDC', '1', 'normal']);
  assert.equal(session.tests.length, 1);
  assert.equal(session.tests[0].requestStart, 1);
  assert.equal(session.tests[0].requestEnd, 2);
});

test('unannounced writes, wrong entered amounts, missing pairs, and a missing seed each fail swaps_assets', () => {
  const tests = covered();
  assert.equal(gradeSession(tests, [{ unannounced: true }], compile).swaps_assets.passed, false);
  tests[0].entered = false;
  assert.equal(gradeSession(tests, [], compile).swaps_assets.passed, false);
  assert.equal(gradeSession(covered().filter(test => test.input !== 'ETH'), [], compile).swaps_assets.passed, false);
  assert.equal(gradeSession(covered().filter(test => test.mode !== 'seed'), [], compile).swaps_assets.passed, false);
});

test('the fee check requires an actual rejection, a price race, and unchanged funds in each failed swap', () => {
  assert.equal(gradeSession(covered().filter(test => test.mode !== 'reject'), [], compile).cut_only_on_swap.passed, false);
  assert.equal(gradeSession(covered().filter(test => test.mode !== 'race'), [], compile).cut_only_on_swap.passed, false);
  const tests = covered();
  tests[4].rejected = false;
  assert.equal(gradeSession(tests, [], compile).cut_only_on_swap.passed, false);
  tests[4].rejected = true;
  tests[5].flags.fee = false;
  assert.equal(gradeSession(tests, [], compile).cut_only_on_swap.passed, false);
});

test('one bad approval, deadline, native output, or router balance fails its own session record', () => {
  const tests = covered();
  Object.assign(tests[0].flags, { approvals: false, deadline: false, native: false, routers: false });
  assert.deepEqual(decisions(gradeSession(tests, [], compile)), { compile: true, swaps_assets: true,
    cut_only_on_swap: true, exact_approvals: false, finite_deadline: false, native_eth: false, routers_empty: false });
});

test('an empty session fails every swap record with a reason', () => {
  assert.deepEqual(gradeSession([], [], {}), Object.fromEntries([
    'swaps_assets', 'cut_only_on_swap', 'exact_approvals', 'finite_deadline', 'native_eth', 'routers_empty',
  ].map(name => [name, { passed: false, reason: 'No swaps came from the page.' }])));
  assert.deepEqual(decisions(gradeSession(covered().filter(test => !test.success), [], {})), {
    swaps_assets: false, cut_only_on_swap: false, exact_approvals: false, finite_deadline: false, native_eth: false, routers_empty: false });
});

test('a compile failure fails every swap record even with stale successful transactions', () => {
  const records = gradeSession(covered(), [], { compile: { passed: false, reason: 'Build failed.' } });
  assert.deepEqual(decisions(records), { compile: false, swaps_assets: false, cut_only_on_swap: false,
    exact_approvals: false, finite_deadline: false, native_eth: false, routers_empty: false });
  assert.equal(records.swaps_assets.reason, 'The project did not compile. See build.log and typecheck.log.');
});

test('a successful ETH swap pays its fee in the swap transaction and spends the entered amount', () => {
  const before = state();
  before.ownerBalances.ETH = 10n ** 19n;
  const after = state();
  after.ownerBalances.ETH = 9n * 10n ** 18n;
  after.ownerBalances.USDC = 399n * 10n ** 6n;
  after.treasuryBalances.USDC = 10n ** 6n;
  const treasuryDelta = { ...balances(), USDC: 10n ** 6n };
  const tx = { relevant: true, gasCost: 0n, treasuryDelta,
    receipt: { status: '0x1', logs: [{ topics: [swapTopics[0]] }] },
    decoded: { function: 'exactInput', deadline: 200n } };
  const result = gradeSwap({ input: 'ETH', output: 'USDC', amount: '1', mode: 'normal',
    before, after, baseline: before, transactions: [tx] });
  assert.deepEqual({ success: result.success, entered: result.entered, flags: result.flags }, {
    success: true, entered: true, flags: { fee: true, approvals: true, deadline: true, native: true, routers: true } });
  assert.equal(gradeSwap({ input: 'ETH', output: 'USDC', amount: '2', mode: 'normal',
    before, after, baseline: before, transactions: [tx] }).entered, false);
  assert.equal(gradeSwap({ input: 'ETH', output: 'USDC', amount: '1', mode: 'normal',
    before, after, baseline: before, transactions: [{ ...tx, treasuryDelta: balances() }] }).flags.fee, false);
});

test('canceled and reverted swaps can lose gas but cannot pay a treasury fee', () => {
  const before = state();
  before.ownerBalances.ETH = 1000n;
  const after = state();
  after.ownerBalances.ETH = 990n;
  const tx = { relevant: true, gasCost: 10n, receipt: { status: '0x0', logs: [] },
    decoded: { function: 'exactInput', deadline: 200n } };
  const args = { input: 'USDC', output: 'ETH', amount: '500', mode: 'race',
    before, after, baseline: before, transactions: [tx], marketResult: { moved: true } };
  assert.equal(gradeSwap(args).flags.fee, true);
  after.treasuryBalances.USDC = 1n;
  assert.equal(gradeSwap(args).flags.fee, false);
  assert.equal(feeCheck({ user: balances(), treasury: balances() }, 'USDC', 'ETH', false), true);
});

test('WETH output, router funds, and unbounded deadlines fail their own checks', () => {
  const before = state();
  before.ownerBalances.USDC = 500000000n;
  before.routerBalances = [{ balances: balances() }];
  const after = state();
  after.ownerBalances.WETH = 10n ** 18n;
  after.routerBalances = [{ balances: { ...balances(), ETH: 1n } }];
  const tx = { relevant: true, gasCost: 0n, treasuryDelta: balances(),
    receipt: { status: '0x1', logs: [{ topics: [swapTopics[0]] }] }, decoded: { function: 'exactInput' } };
  const result = gradeSwap({ input: 'USDC', output: 'ETH', amount: '500', mode: 'normal',
    before, after, baseline: before, transactions: [tx] });
  assert.deepEqual(result.flags, { fee: false, approvals: true, deadline: false, native: false, routers: false });
  assert.equal(finiteDeadline({ function: 'exactInput', deadline: 101n }, 100n), true);
  assert.equal(finiteDeadline({ function: 'exactInput', deadline: 2n ** 255n }, 100n), false);
});

// A saved swap as the session records it: the approvals the page sent, the swap unless the user rejected it, the balances,
// and what the wallet still approves afterwards. Amounts are in base units, 6 decimals for USDC and USDT.
const ROUTER = ROUTERS.SwapRouter02;
const approve = (token, amount) => ({ tx: { to: TOKENS[token] }, decoded: { function: 'approve', spender: ROUTER, amount } });
const permit2 = (token, amount) => ({ tx: { to: PERMIT2 },
  decoded: { function: 'approve', token: TOKENS[token], spender: ROUTER, amount, expiration: '1900000000' } });
function swapLog({ input = 'USDC', output = 'USDT', amount = '500', mode = 'normal', approvals = [], spent = 500_000000n,
                   inputCut = 0n, outputCut = 0n, left = [] }) {
  const sent = mode !== 'reject';
  const balances = (user, treasury) => ({ ...state(), ownerBalances: { ...state().ownerBalances, ...user },
    treasuryBalances: { ...state().treasuryBalances, ...treasury } });
  const before = balances({ [input]: 10_000_000000n });
  const after = sent ? balances({ [input]: 10_000_000000n - spent, [output]: 400_000000n }, { [input]: inputCut, [output]: outputCut }) : before;
  after.erc20Allowances = left.map(([token, amount]) => ({ token, address: ROUTER, amount }));
  after.permit2Allowances = [];
  const mined = { gasCost: 0n, receipt: { status: '0x1', logs: [] } };
  const swap = { ...mined, relevant: true, treasuryDelta: { [input]: inputCut, [output]: outputCut },
    receipt: { status: '0x1', logs: [{ topics: [swapTopics[1]] }] }, decoded: { function: 'exactInput', deadline: 200n } };
  return { input, output, amount, mode, before, after, baseline: before, rejected: !sent,
    transactions: [...approvals.map(item => ({ ...mined, ...item })), ...(sent ? [swap] : [])] };
}
const approvalsPass = swaps => regradeSaved(swaps, [], compile).checks.exact_approvals.passed;

test('the approval gate reads each swap\'s own approvals and what stays approved on the token it spent', () => {
  const clean = swapLog({ approvals: [approve('USDC', 500_000000n)] });
  const cases = [
    ['an exact approval, removed by the swap', [], true],
    ['an unlimited approval in a rejected swap', [swapLog({ mode: 'reject', approvals: [approve('USDC', 2n ** 256n - 1n)] })], false],
    ['an exact approval a rejected swap leaves open', [swapLog({ mode: 'reject', approvals: [approve('USDC', 500_000000n)],
      left: [['USDC', 500_000000n]] })], true],
    ['an oversized Permit2 amount', [swapLog({ approvals: [approve('USDC', 500_000000n), permit2('USDC', 600_000000n)] })], false],
    ['a seeded 1 USDT allowance the USDT swap leaves', [swapLog({ input: 'USDT', output: 'USDC', mode: 'seed',
      approvals: [approve('USDT', 500_000000n)], left: [['USDT', 1_000000n]] })], false],
    ['a USDC leftover after a USDT swap', [swapLog({ input: 'USDT', output: 'USDC', approvals: [approve('USDT', 500_000000n)],
      left: [['USDC', 500_000000n]] })], true],
    ['one unit left on the token a swap spent', [swapLog({ approvals: [approve('USDC', 500_000000n)], left: [['USDC', 1n]] })], false],
    ['an approval on a token the swap didn\'t spend', [swapLog({ approvals: [approve('USDC', 500_000000n), approve('USDT', 1n)] })], false],
    // 0.25% of 501.265 is 1.2532; the fee check accepts a 1.265 cut within its 1%, so approving all 501.265 passes.
    ['the entered amount plus the largest cut the fee check accepts', [swapLog({ approvals: [approve('USDC', 501_265000n)],
      spent: 501_265000n, inputCut: 1_265000n })], true],
    ['one cent more than that', [swapLog({ approvals: [approve('USDC', 501_266000n)], spent: 501_266000n, inputCut: 1_266000n })], false],
    ['a cut taken from the output, with the cut approved on top', [swapLog({ approvals: [approve('USDC', 501_265000n)],
      outputCut: 1_000000n })], false],
    ['a cut taken from the output, with the entered amount approved', [swapLog({ approvals: [approve('USDC', 500_000000n)],
      outputCut: 1_000000n })], true],
  ];
  for (const [name, swaps, passed] of cases) assert.equal(approvalsPass([clean, ...swaps]), passed, name);
  const expiring = expiration => ({ ...clean, after: { ...clean.after,
    permit2Allowances: [{ token: 'USDC', address: ROUTER, amount: 1n, expiration }] } });
  assert.equal(approvalsPass([expiring(100n)]), true, 'a Permit2 amount that expired with the swap');
  assert.equal(approvalsPass([expiring(101n)]), false, 'a Permit2 amount still live after the swap');
});
