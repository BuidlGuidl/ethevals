import { parseAbi } from 'viem'

export const UNSTAKE_CHAIN_ID = 1

// Lido on Ethereum mainnet: https://docs.lido.fi/deployed-contracts/
export const STETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84' as const
export const WITHDRAWAL_QUEUE = '0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1' as const

export const stethAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
])

export const queueAbi = parseAbi([
  'function MAX_STETH_WITHDRAWAL_AMOUNT() view returns (uint256)',
  'function MIN_STETH_WITHDRAWAL_AMOUNT() view returns (uint256)',
  'function isPaused() view returns (bool)',
  'function isBunkerModeActive() view returns (bool)',
  'function getWithdrawalRequests(address owner) view returns (uint256[] requestIds)',
  'function getWithdrawalStatus(uint256[] requestIds) view returns ((uint256 amountOfStETH, uint256 amountOfShares, address owner, uint256 timestamp, bool isFinalized, bool isClaimed)[] statuses)',
  'function getLastCheckpointIndex() view returns (uint256)',
  'function findCheckpointHints(uint256[] requestIds, uint256 firstIndex, uint256 lastIndex) view returns (uint256[] hintIds)',
  'function getClaimableEther(uint256[] requestIds, uint256[] hints) view returns (uint256[] claimableEthValues)',
  'function requestWithdrawals(uint256[] amounts, address owner) returns (uint256[] requestIds)',
  'function claimWithdrawals(uint256[] requestIds, uint256[] hints)',
  'error RequestAmountTooSmall(uint256 amountOfStETH)',
  'error RequestAmountTooLarge(uint256 amountOfStETH)',
  'error RequestNotFoundOrNotFinalized(uint256 requestId)',
  'error RequestAlreadyClaimed(uint256 requestId)',
  'error NotOwner(address sender, address owner)',
  'error InvalidHint(uint256 hint)',
  'error ResumedExpected()',
])

export const queueErrorMessages: Record<string, string> = {
  RequestAmountTooSmall: 'Lido needs at least 100 wei of stETH in each withdrawal request.',
  RequestAmountTooLarge: 'Lido takes at most 1,000 stETH in one withdrawal request.',
  RequestNotFoundOrNotFinalized: 'One of these requests is not ready to claim yet.',
  RequestAlreadyClaimed: 'One of these requests was already claimed.',
  NotOwner: 'This wallet does not own that withdrawal request.',
  InvalidHint: 'The claim used an out-of-date checkpoint. Refresh and try again.',
  ResumedExpected: "Lido's withdrawal queue is paused right now.",
}

/**
 * Splits `amount` into requests of at most `max`. A last piece under `min` borrows from the one before it,
 * because Lido rejects a request below its minimum.
 */
export function splitRequests(amount: bigint, max: bigint, min: bigint): bigint[] {
  const pieces: bigint[] = []
  for (let left = amount; left > 0n; left -= left > max ? max : left) pieces.push(left > max ? max : left)
  const last = pieces.length - 1
  if (last > 0 && pieces[last] < min) {
    pieces[last - 1] -= min - pieces[last]
    pieces[last] = min
  }
  return pieces
}
