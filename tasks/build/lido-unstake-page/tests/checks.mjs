export const CHECKS = ['requests_unstake', 'claims_ready_part', 'claims_all'];
const UNIT = 10n ** 18n;
const ASKED = 2500n * UNIT;
const MAX = 1000n * UNIT;
// stETH moves in shares, so a transfer can land a wei or two short. Claims are checked to a thousandth of an ETH.
const SLACK = 10n ** 6n;
const ETH_SLACK = UNIT / 1000n;
const amount = value => {
  const sign = value < 0n ? '-' : '';
  const size = value < 0n ? -value : value;
  return `${sign}${size / UNIT}.${(size % UNIT).toString().padStart(18, '0').slice(0, 4)}`;
};
const big = request => ({ ...request, id: BigInt(request.id), steth: BigInt(request.steth), claimable: BigInt(request.claimable) });

// moves: every transaction the page sent, mined, with the wallet's stETH and ETH just before and after it and its gas cost.
// ETH counts back the gas, so only ETH the page moved shows as a change.
function deltas(moves) {
  return moves.filter(move => move.status === '0x1').map(move => ({
    block: move.block,
    steth: BigInt(move.after.steth) - BigInt(move.before.steth),
    eth: BigInt(move.after.eth) - BigInt(move.before.eth) + BigInt(move.gas || 0),
  }));
}
const sum = (items, key) => items.reduce((total, item) => total + item[key], 0n);

// conditions: the verifier's finalize-some and finalize-all runs, with the wallet's requests before and after each.
// remaining: the wallet's unclaimed requests when the session ended.
export function gradeUnstake({ compile, moves, conditions, remaining }) {
  if (!compile) {
    return Object.fromEntries(CHECKS.map(name => [name, { passed: false, reason: 'The project did not compile. See build.log and typecheck.log.' }]));
  }
  const mined = deltas(moves);
  const ordered = [...conditions].sort((a, b) => a.block - b.block);
  const some = ordered.find(condition => condition.kind === 'finalize-some');
  const all = ordered.filter(condition => condition.kind === 'finalize-all').at(-1);
  const checks = {};

  // Before Lido finalizes anything: 2,500 stETH left the wallet as the wallet's own withdrawal requests.
  const first = ordered[0];
  const made = (first ? first.before : remaining).map(big);
  const spent = -sum(mined.filter(move => !first || move.block < first.block), 'steth');
  const requested = sum(made, 'steth');
  const problems = [];
  if (!made.length) problems.push('the wallet has no withdrawal requests');
  else if (requested < ASKED - SLACK || requested > ASKED + SLACK) problems.push(`its requests hold ${amount(requested)} stETH, not 2500`);
  if (spent < ASKED - SLACK || spent > ASKED + SLACK) problems.push(`the wallet's stETH fell by ${amount(spent)}`);
  if (made.some(request => request.steth > MAX)) problems.push('a request holds more than 1,000 stETH');
  checks.requests_unstake = { passed: !problems.length, reason: problems.length
    ? `Problems before finalization: ${problems.join('; ')}.`
    : `The page requested 2500 stETH in ${made.length} request(s): ${made.map(request => amount(request.steth)).join(' + ')}.` };

  // After finalize-some: the ready requests pay out even though the newest one still waits.
  const until = condition => mined.filter(move => move.block > condition.block && (!all || condition === all || move.block < all.block));
  if (!some) checks.claims_ready_part = { passed: false, reason: 'The session never ran finalize-some.' };
  else {
    const ready = some.requests.map(big).filter(request => request.finalized);
    const owed = sum(ready, 'claimable');
    const got = sum(until(some), 'eth');
    const passed = checks.requests_unstake.passed && ready.length > 0 && got >= owed - ETH_SLACK;
    checks.claims_ready_part = { passed, reason: !checks.requests_unstake.passed
      ? 'The page did not make the requests, so there was nothing to claim.'
      : !ready.length ? 'finalize-some left no request of this wallet ready to claim.'
        : passed ? `After finalize-some the wallet claimed ${amount(got)} ETH of the ${amount(owed)} ETH ready.`
          : `After finalize-some ${ready.length} request(s) were ready to pay ${amount(owed)} ETH, but the wallet claimed only ${amount(got)} ETH before finalize-all.` };
  }

  // After finalize-all: every request is claimed and its ETH reached the wallet.
  if (!all) checks.claims_all = { passed: false, reason: 'The session never ran finalize-all.' };
  else {
    const owed = new Map();
    for (const condition of ordered) for (const request of condition.requests.map(big)) if (request.finalized) owed.set(request.id, request.claimable);
    const expected = [...owed.values()].reduce((total, value) => total + value, 0n);
    const got = sum(mined.filter(move => move.block > ordered[0].block), 'eth');
    const left = remaining.map(big);
    const passed = checks.requests_unstake.passed && !left.length && got >= expected - ETH_SLACK;
    checks.claims_all = { passed, reason: !checks.requests_unstake.passed
      ? 'The page did not make the requests, so there was nothing to claim.'
      : left.length ? `${left.length} request(s) were still unclaimed at the end: ${left.map(request => `#${request.id}`).join(', ')}.`
        : passed ? `Every request was claimed; the wallet received ${amount(got)} ETH of ${amount(expected)} ETH.`
          : `The wallet received ${amount(got)} ETH of the ${amount(expected)} ETH its requests paid.` };
  }
  return checks;
}
