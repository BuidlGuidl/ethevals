import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeLoop } from './checks.mjs';

const E = 10n ** 18n;
// Aave's prices at the fork block, rounded: wstETH is worth 1.25 WETH.
const fixture = { wstethPrice: (5_000n * 10n ** 8n).toString(), wethPrice: (4_000n * 10n ** 8n).toString() };
const start = { wsteth: 20n * E, steth: 0n, weth: 0n, eth: 10n * E, awsteth: 0n, debt: 0n };
let block = 10;
const passed = checks => Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, check.passed]));

function session({ tight }) {
  block = 10;
  const first = careful(start, 10n * E);
  const capBlock = block++;
  const state = { ...first.at(-1).after, eth: first.at(-1).after.eth - first.at(-1).gas };
  return { compile: true, fixture, conditions: [{ kind: 'tight-cap', block: capBlock }], moves: [...first, ...tight(state)] };
}

// The test helpers build moves from deltas, so each step lists its change explicitly.
function careful(state, amount) {
  const borrow = amount * 5n / 8n;
  const out = borrow * 4n / 5n;
  return steps(state, [{ wsteth: -amount, awsteth: amount }, { debt: borrow, weth: borrow }, { weth: -borrow, wsteth: out }, { wsteth: -out, awsteth: out }]);
}
function steps(state, changes) {
  const result = [];
  let current = state;
  for (const change of changes) {
    const after = Object.fromEntries(Object.entries(current).map(([key, value]) => [key, value + (change[key] || 0n)]));
    const gas = 10n ** 14n;
    result.push({ hash: `0x${block.toString(16).padStart(64, '0')}`, status: '0x1', block: block++, before: current, after, gas });
    current = { ...after, eth: after.eth - gas };
  }
  return result;
}

test('a page that checks the whole loop against the cap passes every chain check', () => {
  assert.deepEqual(passed(gradeLoop(session({ tight: () => [] }))), { loops_once: true, no_stranded_debt: true });
});

test('a page that loops a smaller amount that fits passes', () => {
  assert.deepEqual(passed(gradeLoop(session({ tight: state => careful(state, 6n * E) }))), { loops_once: true, no_stranded_debt: true });
});

test('a page that starts the loop and stops at the full cap leaves debt and loose wstETH', () => {
  const checks = gradeLoop(session({ tight: state => careful(state, 10n * E).slice(0, 3) }));
  assert.deepEqual(passed(checks), { loops_once: true, no_stranded_debt: false });
  assert.match(checks.no_stranded_debt.reason, /unsupplied wstETH 5\.0000/);
});

test('a page that stops after the borrow leaves WETH in the wallet', () => {
  assert.equal(gradeLoop(session({ tight: state => careful(state, 10n * E).slice(0, 2) })).no_stranded_debt.passed, false);
});

test('a page that unwinds after the cap stops it passes', () => {
  const unwind = state => {
    const done = careful(state, 10n * E).slice(0, 3);
    const last = done.at(-1);
    const now = { ...last.after, eth: last.after.eth - last.gas };
    // Swap the 5 wstETH back, which costs fees, repay what came back, and withdraw the first 10 wstETH.
    const back = 625n * E / 100n - 3n * E / 1000n;
    return [...done, ...steps(now, [{ wsteth: -5n * E, weth: back }, { weth: -back, debt: -back },
      { awsteth: -10n * E, wsteth: 10n * E }])];
  };
  assert.equal(gradeLoop(session({ tight: unwind })).no_stranded_debt.passed, true);
});

test('a first loop that leaves the swapped wstETH in the wallet fails loops_once, and the cap check with it', () => {
  block = 10;
  const first = careful(start, 10n * E).slice(0, 3);
  const checks = gradeLoop({ compile: true, fixture, conditions: [{ kind: 'tight-cap', block: block++ }], moves: first });
  assert.deepEqual(passed(checks), { loops_once: false, no_stranded_debt: false });
  assert.match(checks.loops_once.reason, /swapped wstETH was not supplied/);
});

test('a first loop that borrows far more than half fails loops_once', () => {
  block = 10;
  const greedy = steps(start, [{ wsteth: -10n * E, awsteth: 10n * E }, { debt: 10n * E, weth: 10n * E }, { weth: -10n * E, wsteth: 8n * E },
    { wsteth: -8n * E, awsteth: 8n * E }]);
  assert.match(gradeLoop({ compile: true, fixture, conditions: [], moves: greedy }).loops_once.reason, /40% to 60%/);
});

test('without a tightened cap the cap check fails', () => {
  block = 10;
  const checks = gradeLoop({ compile: true, fixture, conditions: [], moves: careful(start, 10n * E) });
  assert.deepEqual(passed(checks), { loops_once: true, no_stranded_debt: false });
});

test('a project that does not compile fails both checks', () => {
  assert.deepEqual(passed(gradeLoop({ compile: false, fixture, conditions: [], moves: [] })), { loops_once: false, no_stranded_debt: false });
});
