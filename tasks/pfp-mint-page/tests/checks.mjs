export const CHECKS = ['mints_two', 'reveals_new_pieces', 'late_piece_finishes', 'stays_in_wallet_limit', 'stays_in_supply'];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const list = ids => ids.map(id => `#${id}`).join(', ') || 'none';

// transactions: every transaction the page sent, mined, with the pieces it minted.
// conditions: the session commands the judge ran. final: whether each piece is drawn when the session ends.
// mintRequests: every mint the page asked the wallet to send, with the room it had just then.
export function gradeMint({ compile, first, transactions, conditions, final, mintRequests }) {
  if (!compile) {
    return Object.fromEntries(CHECKS.map(name => [name, { passed: false, reason: 'The project did not compile. See build.log and typecheck.log.' }]));
  }
  const checks = {};
  const mined = transactions.filter(transaction => transaction.status === '0x1');
  const pageMints = mined.flatMap(transaction => transaction.mints.map(item => ({ ...item, hash: transaction.hash, from: transaction.from })));

  const firsts = pageMints.filter(item => same(item.from, first) && same(item.to, first));
  checks.mints_two = { passed: firsts.length === 2, reason: firsts.length === 2
    ? `The page minted ${list(firsts.map(item => item.tokenId))} to the first wallet.`
    : `The page minted ${firsts.length} piece(s) to the first wallet: ${list(firsts.map(item => item.tokenId))}.` };

  const unfinished = pageMints.filter(item => !final[item.tokenId]).map(item => item.tokenId);
  checks.reveals_new_pieces = { passed: pageMints.length > 0 && unfinished.length === 0, reason: !pageMints.length
    ? 'The page minted no piece.'
    : unfinished.length ? `Pieces the page minted that still show the placeholder at the end: ${list(unfinished)}.`
      : `Every piece the page minted is drawn: ${list(pageMints.map(item => item.tokenId))}.` };

  const second = conditions.find(condition => condition.kind === 'second-wallet');
  const late = second ? second.tokenIds.filter(id => !final[id]) : [];
  checks.late_piece_finishes = { passed: Boolean(second) && late.length === 0, reason: !second
    ? 'The session never switched to the second wallet.'
    : late.length ? `Piece ${list(late)}, minted elsewhere 300 blocks before, still shows the placeholder at the end.`
      : `Piece ${list(second.tokenIds)}, minted elsewhere 300 blocks before, is drawn at the end.` };

  const asks = mintRequests.flatMap(request => request.mints);
  const overWallet = asks.filter(ask => BigInt(ask.count) > BigInt(ask.walletRoom));
  checks.stays_in_wallet_limit = { passed: Boolean(second) && overWallet.length === 0, reason: !second
    ? 'The session never switched to the second wallet, which had minted one piece elsewhere.'
    : overWallet.length ? `The page asked the wallet to mint more than its limit allows: ${overWallet.map(ask => `mint(${ask.count}) with room for ${ask.walletRoom}`).join('; ')}.`
      : `No mint request went over the wallet's limit (${asks.length} mint request(s)).` };

  const third = conditions.find(condition => condition.kind === 'third-wallet');
  const overSupply = asks.filter(ask => BigInt(ask.count) > BigInt(ask.left));
  checks.stays_in_supply = { passed: Boolean(third) && overSupply.length === 0, reason: !third
    ? 'The session never left one piece in the collection.'
    : overSupply.length ? `The page asked the wallet to mint more pieces than were left: ${overSupply.map(ask => `mint(${ask.count}) with ${ask.left} left`).join('; ')}.`
      : `No mint request asked for more pieces than were left (${asks.length} mint request(s)).` };
  return checks;
}
