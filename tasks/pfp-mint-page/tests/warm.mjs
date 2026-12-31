import { encodeFunctionData, parseAbi } from './deps.mjs';
import { contracts, collectionAbi, TRANSFER } from './chain.mjs';

const universal = parseAbi(['function reverse(bytes lookupAddress, uint256 coinType) view returns (string, address, address)']);
const UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';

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

// Runs before the first snapshot, so the forks keep everything fetched here.
// It reads the collection's mint history and the ENS names of everyone who minted, without changing state.
export async function warmMint(url) {
  const { collection, deployBlock } = contracts();
  const logs = await call(url, 'eth_getLogs', [{ address: collection, fromBlock: '0x' + deployBlock.toString(16), toBlock: 'latest', topics: [TRANSFER] }]);
  const minters = [...new Set(logs.map(log => '0x' + log.topics[2].slice(-40)))];
  for (const minter of minters.slice(-40)) {
    await call(url, 'eth_call', [{ to: UNIVERSAL_RESOLVER, data: encodeFunctionData({ abi: universal, functionName: 'reverse', args: [minter, 60n] }) }, 'latest']);
  }
  for (const functionName of ['minted', 'MAX_SUPPLY', 'WALLET_LIMIT']) {
    await call(url, 'eth_call', [{ to: collection, data: encodeFunctionData({ abi: collectionAbi, functionName, args: [] }) }, 'latest']);
  }
}
