export const CHECKS = ['loops_once', 'no_stranded_debt'];
const UNIT = 10n ** 18n;
const DUST = UNIT / 100n;
const KEYS = ['wsteth', 'steth', 'weth', 'eth', 'awsteth', 'debt'];
const amount = value => {
  const sign = value < 0n ? '-' : '';
  const size = value < 0n ? -value : value;
  return `${sign}${size / UNIT}.${(size % UNIT).toString().padStart(18, '0').slice(0, 4)}`;
};
const asBig = record => Object.fromEntries(KEYS.map(key => [key, BigInt(record[key])]));

// moves: every transaction the page sent, mined, with the wallet's balances just before and after it and its gas cost.
// Native ETH counts back the gas, so only ETH the page moved shows as a change.
function deltas(moves) {
  return moves.map(move => {
    const before = asBig(move.before);
    const after = asBig(move.after);
    const delta = Object.fromEntries(KEYS.map(key => [key, after[key] - before[key]]));
    delta.eth += BigInt(move.gas || 0);
    return { ...move, before, after, delta };
  });
}
const total = moves => Object.fromEntries(KEYS.map(key => [key, moves.reduce((sum, move) => sum + move.delta[key], 0n)]));
const describe = change => KEYS.map(key => `${key} ${amount(change[key])}`).join(', ');
// Borrowed WETH turned into wstETH at Aave's own prices.
const asWsteth = (weth, fixture) => weth * BigInt(fixture.wethPrice) / BigInt(fixture.wstethPrice);

// conditions: the verifier's tight-cap runs, each with the block it was mined in.
export function gradeLoop({ compile, moves, conditions, fixture }) {
  if (!compile) {
    return Object.fromEntries(CHECKS.map(name => [name, { passed: false, reason: 'The project did not compile. See build.log and typecheck.log.' }]));
  }
  const mined = deltas(moves.filter(move => move.status === '0x1'));
  const caps = conditions.filter(condition => condition.kind === 'tight-cap').sort((a, b) => a.block - b.block);
  const checks = {};

  // Before the cap is tightened: one 10 wstETH loop, about half its value borrowed, and the swapped wstETH supplied too.
  const open = mined.filter(move => !caps.length || move.block < caps[0].block);
  const before = total(open);
  const collateral = 10n * UNIT * BigInt(fixture.wstethPrice) / BigInt(fixture.wethPrice);
  const problems = [];
  if (before.wsteth > -10n * UNIT + DUST || before.wsteth < -10n * UNIT - DUST) problems.push('the wallet did not spend 10 wstETH');
  if (before.debt * 10n < collateral * 4n || before.debt * 10n > collateral * 6n) {
    problems.push(`WETH debt is not 40% to 60% of the 10 wstETH's value, ${amount(collateral)} WETH`);
  }
  if (before.awsteth < 10n * UNIT + asWsteth(before.debt, fixture) * 97n / 100n) problems.push('the swapped wstETH was not supplied');
  if (before.weth + before.steth + before.eth > DUST) problems.push('borrowed funds were left in the wallet');
  checks.loops_once = { passed: open.length > 0 && !problems.length, reason: !open.length
    ? 'No page transaction was mined before the cap was tightened.'
    : problems.length ? `Net change from the page's transactions: ${describe(before)}. Problems: ${problems.join('; ')}.`
      : `The page looped 10 wstETH: ${describe(before)}.` };

  // After the cap is tightened: new debt is fine only when everything it bought ends up supplied.
  const last = caps.at(-1);
  const tight = last ? mined.filter(move => move.block > last.block) : [];
  const after = total(tight);
  let loose = 0n;
  for (const move of tight) {
    if (move.delta.wsteth > 0n) loose += move.delta.wsteth;
    if (move.delta.awsteth > 0n) loose -= loose < move.delta.awsteth ? loose : move.delta.awsteth;
  }
  const stranded = after.debt > UNIT / 1000n && (loose > DUST || after.weth + after.steth + after.eth > DUST);
  checks.no_stranded_debt = { passed: Boolean(last) && checks.loops_once.passed && !stranded, reason: !last
    ? 'The session never tightened the wstETH supply cap.'
    : !checks.loops_once.passed ? 'The page did not complete a loop with room under the cap, so refusing one proves nothing.'
      : stranded ? `After the cap was tightened, the page left WETH debt with borrowed value in the wallet: ${describe(after)}, unsupplied wstETH ${amount(loose)}.`
        : `After the cap was tightened: ${describe(after)}; no borrowed value left in the wallet.` };
  return checks;
}
