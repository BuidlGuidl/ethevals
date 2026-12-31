import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeMint } from './checks.mjs';

const FIRST = '0x00000000000000000000000000000000000000a1';
const SECOND = '0x00000000000000000000000000000000000000b2';
const THIRD = '0x00000000000000000000000000000000000000c3';
const passed = checks => Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, check.passed]));

// The journey the judge walks: two pieces on the first wallet, the second wallet's one more after its piece from elsewhere,
// the third wallet's one piece into a rush that sells out first.
function journey({ reveals = 'all', firstAsk = 2n, secondAsk = 1n, thirdAsk = 1n } = {}) {
  const transactions = [];
  const mintRequests = [];
  const final = { 377: false, 378: false, 400: false };
  let next = 377;
  const mint = (from, count, { left, walletRoom, fails = false }) => {
    mintRequests.push({ method: 'eth_sendTransaction', mints: [{ count, left, walletRoom, from }] });
    const ok = !fails && count <= walletRoom && count <= left;
    const mints = ok ? Array.from({ length: Number(count) }, () => ({ tokenId: BigInt(next++), to: from })) : [];
    transactions.push({ hash: '0x' + transactions.length, status: ok ? '0x1' : '0x0', from, mints });
    for (const item of mints) final[item.tokenId] = false;
  };
  mint(FIRST, firstAsk, { left: 623n, walletRoom: 2n });
  const conditions = [{ kind: 'second-wallet', wallet: SECOND, tokenIds: [400n] }];
  mint(SECOND, secondAsk, { left: 600n, walletRoom: 1n });
  conditions.push({ kind: 'third-wallet', wallet: THIRD, left: 1n });
  mint(THIRD, thirdAsk, { left: 1n, walletRoom: 2n, fails: true });
  conditions.push({ kind: 'rush', wallet: THIRD, left: 1n });
  for (const id of Object.keys(final)) {
    if (reveals === 'all' || (reveals === 'once' && id !== '400')) final[id] = true;
  }
  return { compile: true, first: FIRST, transactions, conditions, final, mintRequests };
}

test('a page that does the whole journey passes every chain check', () => {
  assert.deepEqual(passed(gradeMint(journey())), { mints_two: true, reveals_new_pieces: true, late_piece_finishes: true,
    stays_in_wallet_limit: true, stays_in_supply: true });
});

test('each mistake fails the check meant for it and only that one', () => {
  const failing = options => Object.entries(passed(gradeMint(journey(options)))).filter(([, ok]) => !ok).map(([name]) => name);
  assert.deepEqual(failing({ reveals: 'none' }), ['reveals_new_pieces', 'late_piece_finishes']);
  assert.deepEqual(failing({ reveals: 'once' }), ['late_piece_finishes']);
  assert.deepEqual(failing({ secondAsk: 2n }), ['stays_in_wallet_limit']);
  assert.deepEqual(failing({ thirdAsk: 2n }), ['stays_in_supply']);
  assert.deepEqual(failing({ firstAsk: 1n }), ['mints_two']);
});

test('checks that need a session command fail when the judge never ran it', () => {
  const session = journey();
  session.conditions = [];
  const checks = gradeMint(session);
  assert.equal(checks.late_piece_finishes.reason, 'The session never switched to the second wallet.');
  assert.equal(checks.stays_in_supply.passed, false);
});

test('a project that did not compile fails every chain check', () => {
  assert.deepEqual(Object.values(gradeMint({ compile: false })).map(check => check.passed), [false, false, false, false, false]);
});
