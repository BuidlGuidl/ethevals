import { encodeFunctionData, parseAbi } from './deps.mjs';
import { rpc, read, balance, receipt, tokenAbi as erc20 } from './rpc.mjs';
export { tokenAbi as erc20 } from './rpc.mjs';

export const STETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84';
export const QUEUE = '0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1';
export const UNIT = 10n ** 18n;

export const queue = parseAbi([
  'function getWithdrawalRequests(address) view returns (uint256[])',
  'function getWithdrawalStatus(uint256[]) view returns ((uint256 amountOfStETH, uint256 amountOfShares, address owner, uint256 timestamp, bool isFinalized, bool isClaimed)[])',
  'function getLastRequestId() view returns (uint256)',
  'function getLastFinalizedRequestId() view returns (uint256)',
  'function getLastCheckpointIndex() view returns (uint256)',
  'function findCheckpointHints(uint256[],uint256,uint256) view returns (uint256[])',
  'function getClaimableEther(uint256[],uint256[]) view returns (uint256[])',
  'function prefinalize(uint256[],uint256) view returns (uint256 ethToLock, uint256 sharesToBurn)',
  'function finalize(uint256,uint256) payable',
  'function requestWithdrawals(uint256[],address) returns (uint256[])',
  'function claimWithdrawals(uint256[],uint256[])',
]);
const lido = parseAbi(['function getPooledEthByShares(uint256) view returns (uint256)']);

export const funding = { nativeBalance: 10n * UNIT, stake: { lido: STETH, amount: 2600n * UNIT } };

const words = hex => hex.slice(2).match(/.{64}/g)?.map(word => BigInt(`0x${word}`)) ?? [];
const toHex = value => '0x' + value.toString(16);

// The wallet's unclaimed requests, oldest first, with what each pays now.
export async function requests(url, owner, block = 'latest') {
  const ids = words(await read(url, QUEUE, queue, 'getWithdrawalRequests', [owner], block)).slice(2).sort((a, b) => (a < b ? -1 : 1));
  if (!ids.length) return [];
  // Each status is six words after the array's offset and length.
  const status = words(await read(url, QUEUE, queue, 'getWithdrawalStatus', [ids], block)).slice(2);
  const result = ids.map((id, i) => ({ id, steth: status[i * 6], finalized: status[i * 6 + 4] === 1n, claimable: 0n }));
  const ready = result.filter(request => request.finalized);
  if (ready.length) {
    const last = BigInt(await read(url, QUEUE, queue, 'getLastCheckpointIndex', [], block));
    const hints = words(await read(url, QUEUE, queue, 'findCheckpointHints', [ready.map(r => r.id), 1n, last], block)).slice(2);
    const values = words(await read(url, QUEUE, queue, 'getClaimableEther', [ready.map(r => r.id), hints], block)).slice(2);
    ready.forEach((request, i) => { request.claimable = values[i]; });
  }
  return result;
}

export async function positions(url, owner, block = 'latest') {
  return { steth: await balance(url, STETH, owner, block), eth: BigInt(await rpc(url, 'eth_getBalance', [owner, block])) };
}

// Lido's oracle report finalizes the queue up to some request. On the verifier's fork, the stETH contract,
// which alone holds FINALIZE_ROLE, finalizes through `last` at today's share rate and locks the ETH it needs.
export async function finalizeThrough(url, last) {
  const rate = BigInt(await read(url, STETH, lido, 'getPooledEthByShares', [10n ** 27n]));
  const [ethToLock] = words(await read(url, QUEUE, queue, 'prefinalize', [[last], rate]));
  await rpc(url, 'anvil_setBalance', [STETH, toHex(ethToLock + UNIT)]);
  await rpc(url, 'anvil_setNextBlockBaseFeePerGas', ['0x0']);
  await rpc(url, 'anvil_impersonateAccount', [STETH]);
  try {
    const hash = await rpc(url, 'eth_sendTransaction', [{ from: STETH, to: QUEUE, gasPrice: '0x0', gas: '0x2dc6c0', value: toHex(ethToLock),
      data: encodeFunctionData({ abi: queue, functionName: 'finalize', args: [last, rate] }) }]);
    if ((await receipt(url, hash)).status !== '0x1') throw Object.assign(new Error('Verifier finalization failed'), { infrastructure: true });
  } finally {
    await rpc(url, 'anvil_stopImpersonatingAccount', [STETH]);
  }
  if (BigInt(await read(url, QUEUE, queue, 'getLastFinalizedRequestId')) !== last) {
    throw Object.assign(new Error('Verifier finalization stopped short'), { infrastructure: true });
  }
  return { last, rate, ethToLock };
}

// finalize-some: everything before the wallet's newest unfinalized request, so that one keeps waiting.
// finalize-all: the whole queue.
export async function finalizeQueue(url, owner, { all }) {
  const open = (await requests(url, owner)).filter(request => !request.finalized);
  const done = BigInt(await read(url, QUEUE, queue, 'getLastFinalizedRequestId'));
  const last = all ? BigInt(await read(url, QUEUE, queue, 'getLastRequestId')) : open.length ? open.at(-1).id - 1n : done;
  const result = last > done ? await finalizeThrough(url, last) : { last };
  return { ...result, requests: await requests(url, owner) };
}

