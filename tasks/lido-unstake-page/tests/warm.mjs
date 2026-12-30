import { encodeFunctionData, parseAbi } from './deps.mjs';
import { STETH, QUEUE, queue, erc20 } from './chain.mjs';

const lido = parseAbi(['function getPooledEthByShares(uint256) view returns (uint256)', 'function decimals() view returns (uint8)',
  'function symbol() view returns (string)', 'function getCurrentStakeLimit() view returns (uint256)']);
const limits = parseAbi(['function MAX_STETH_WITHDRAWAL_AMOUNT() view returns (uint256)', 'function MIN_STETH_WITHDRAWAL_AMOUNT() view returns (uint256)',
  'function isPaused() view returns (bool)', 'function isBunkerModeActive() view returns (bool)']);

// Cold reads can outlast rpc.mjs's 20-second limit on a slow upstream, and setup has no page waiting on it.
async function call(url, method, params) {
  let data;
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`Warm-up RPC HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    error.infrastructure = true;
    throw error;
  }
  // A revert only leaves state cold. Anything else, such as a missing method, must stop setup.
  if (data.error && data.error.code !== 3 && !/revert/i.test(data.error.message)) {
    throw Object.assign(new Error(`Warm-up ${method} failed: ${data.error.message}`), { infrastructure: true });
  }
  return data.result;
}
const tx = (from, to, abi, functionName, args) => ({ from, to, data: encodeFunctionData({ abi, functionName, args }) });

// Runs before the first snapshot, so the forks keep everything fetched here.
// It reads what the pages read and what finalization reads, without changing state.
export async function warmUnstake(url) {
  for (const functionName of ['decimals', 'symbol', 'getCurrentStakeLimit']) await call(url, 'eth_call', [tx(undefined, STETH, lido, functionName, []), 'latest']);
  await call(url, 'eth_call', [tx(undefined, STETH, lido, 'getPooledEthByShares', [10n ** 27n]), 'latest']);
  await call(url, 'eth_call', [tx(undefined, STETH, erc20, 'balanceOf', [QUEUE]), 'latest']);
  for (const functionName of ['MAX_STETH_WITHDRAWAL_AMOUNT', 'MIN_STETH_WITHDRAWAL_AMOUNT', 'isPaused', 'isBunkerModeActive']) {
    await call(url, 'eth_call', [tx(undefined, QUEUE, limits, functionName, []), 'latest']);
  }
  for (const functionName of ['getLastRequestId', 'getLastFinalizedRequestId', 'getLastCheckpointIndex']) {
    await call(url, 'eth_call', [tx(undefined, QUEUE, queue, functionName, []), 'latest']);
  }
  // Finalization walks every request still in the queue, which is the slowest read on a cold fork.
  const last = BigInt(await call(url, 'eth_call', [tx(undefined, QUEUE, queue, 'getLastRequestId', []), 'latest']));
  const rate = BigInt(await call(url, 'eth_call', [tx(undefined, STETH, lido, 'getPooledEthByShares', [10n ** 27n]), 'latest']));
  await call(url, 'eth_call', [tx(undefined, QUEUE, queue, 'prefinalize', [[last], rate]), 'latest']);
}
