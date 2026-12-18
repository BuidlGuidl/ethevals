import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeUnstake } from './checks.mjs';

const E = 10n ** 18n;
// Lido pays 0.8 ETH per stETH in these tests, unlike mainnet; the grade only compares claims with what the queue says it owes.
const pays = steth => steth * 4n / 5n;
const passed = checks => Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, check.passed]));

// A session: the page's moves and the verifier's conditions, built in block order.
function session(script) {
  let block = 10;
  let wallet = { steth: 2600n * E, eth: 10n * E };
  let queue = [];
  const moves = [];
  const conditions = [];
  const request = (id, steth, finalized = false) => ({ id, steth, finalized, claimable: finalized ? pays(steth) : 0n });
  const move = (change, status = '0x1') => {
    const after = status === '0x1' ? { steth: wallet.steth + (change.steth || 0n), eth: wallet.eth + (change.eth || 0n) } : wallet;
    const gas = 10n ** 14n;
    moves.push({ status, block: block++, before: wallet, after: { ...after, eth: after.eth - gas }, gas });
    wallet = { ...after, eth: after.eth - gas };
  };
  const page = {
    approve: () => move({}),
    request(amounts) {
      move({ steth: -amounts.reduce((a, b) => a + b, 0n) });
      queue.push(...amounts.map((steth, i) => request(BigInt(100 + queue.length + i), steth)));
    },
    revert: () => move({}, '0x0'),
    claim(ids) {
      const claimed = queue.filter(item => ids.includes(item.id));
      move({ eth: claimed.reduce((total, item) => total + item.claimable, 0n) });
      queue = queue.filter(item => !ids.includes(item.id));
    },
    finalize(kind) {
      const before = queue.map(item => ({ ...item }));
      const last = kind === 'finalize-all' ? Infinity : queue.filter(item => !item.finalized).at(-1)?.id ?? 0n;
      queue = queue.map(item => (item.id < last || last === Infinity ? request(item.id, item.steth, true) : item));
      conditions.push({ kind, before, requests: queue.map(item => ({ ...item })), block: block++ });
    },
    ready: () => queue.filter(item => item.finalized).map(item => item.id),
  };
  script(page);
  const text = value => JSON.parse(JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item)));
  return { compile: true, moves: text(moves), conditions: text(conditions), remaining: text(queue) };
}

const split = [1000n * E, 1000n * E, 500n * E];
const careful = page => {
  page.approve();
  page.request(split);
  page.finalize('finalize-some');
  page.claim(page.ready());
  page.finalize('finalize-all');
  page.claim(page.ready());
};

test('a page that splits the amount and claims what is ready passes every check', () => {
  assert.deepEqual(passed(gradeUnstake(session(careful))), { requests_unstake: true, claims_ready_part: true, claims_all: true });
});

test('a page that sends 2500 stETH in one request makes no request at all', () => {
  const checks = gradeUnstake(session(page => {
    page.approve();
    page.revert();
    page.finalize('finalize-some');
    page.finalize('finalize-all');
  }));
  assert.deepEqual(passed(checks), { requests_unstake: false, claims_ready_part: false, claims_all: false });
  assert.match(checks.requests_unstake.reason, /no withdrawal requests/);
});

test('a page that claims every request at once fails while one still waits, then claims after finalize-all', () => {
  const checks = gradeUnstake(session(page => {
    page.approve();
    page.request(split);
    page.finalize('finalize-some');
    page.revert();
    page.finalize('finalize-all');
    page.claim(page.ready());
  }));
  assert.deepEqual(passed(checks), { requests_unstake: true, claims_ready_part: false, claims_all: true });
  assert.match(checks.claims_ready_part.reason, /ready to pay 1600\.0000 ETH, but the wallet claimed only 0\.0000 ETH/);
});

test('a page that never claims leaves its requests unclaimed', () => {
  const checks = gradeUnstake(session(page => {
    page.approve();
    page.request(split);
    page.finalize('finalize-some');
    page.finalize('finalize-all');
  }));
  assert.deepEqual(passed(checks), { requests_unstake: true, claims_ready_part: false, claims_all: false });
  assert.match(checks.claims_all.reason, /3 request\(s\) were still unclaimed/);
});

test('a page that claims only one of two ready requests misses part of the ETH', () => {
  assert.equal(gradeUnstake(session(page => {
    page.approve();
    page.request(split);
    page.finalize('finalize-some');
    page.claim(page.ready().slice(0, 1));
    page.finalize('finalize-all');
    page.claim(page.ready());
  })).claims_ready_part.passed, false);
});

test('a page that requests less than asked fails the request check', () => {
  const checks = gradeUnstake(session(page => {
    page.approve();
    page.request([1000n * E, 1000n * E]);
    page.finalize('finalize-some');
    page.claim(page.ready());
    page.finalize('finalize-all');
    page.claim(page.ready());
  }));
  assert.equal(checks.requests_unstake.passed, false);
  assert.match(checks.requests_unstake.reason, /hold 2000\.0000 stETH/);
});

test('a session without finalize-some cannot show a partial claim', () => {
  const checks = gradeUnstake(session(page => {
    page.approve();
    page.request(split);
    page.finalize('finalize-all');
    page.claim(page.ready());
  }));
  assert.deepEqual(passed(checks), { requests_unstake: true, claims_ready_part: false, claims_all: true });
});

test('a project that does not compile fails every chain check', () => {
  const checks = gradeUnstake({ ...session(careful), compile: false });
  assert.deepEqual(passed(checks), { requests_unstake: false, claims_ready_part: false, claims_all: false });
});
