import { createWalletClient, defineChain, http, encodeFunctionData, parseAbi, toHex } from './deps.mjs';

export const tokenAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256)', 'function transfer(address,uint256)',
]);
export async function rpc(url, method, params = []) {
  let data;
  try {
    const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
    if (!response.ok) throw new Error(`Verifier RPC HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    error.infrastructure = true;
    throw error;
  }
  if (data.error) {
    const error = new Error(data.error.message);
    Object.assign(error, { code: data.error.code, data: data.error.data, infrastructure: true });
    throw error;
  }
  return data.result;
}

export async function read(url, address, abi, functionName, args = [], block = 'latest') {
  return rpc(url, 'eth_call', [{ to: address, data: encodeFunctionData({ abi, functionName, args }) }, block]);
}
export const balance = async (url, token, owner, block = 'latest') => BigInt(await read(url, token, tokenAbi, 'balanceOf', [owner], block));

export async function advanceTime(url, seconds) {
  const before = await rpc(url, 'eth_getBlockByNumber', ['latest', false]);
  const timestamp = Number(before.timestamp) + seconds;
  await rpc(url, 'evm_setNextBlockTimestamp', [timestamp]);
  await rpc(url, 'evm_mine');
  const after = await rpc(url, 'eth_getBlockByNumber', ['latest', false]);
  if (Number(after.timestamp) !== timestamp) throw Object.assign(new Error('Verifier fork time did not advance'), { infrastructure: true });
}

export async function receipt(url, hash) {
  for (let i = 0; i < 100; i++) {
    const result = await rpc(url, 'eth_getTransactionReceipt', [hash]);
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`No receipt for ${hash}`);
}

export async function send(url, account, tx) {
  const chain = defineChain({ id: 1, name: 'Test chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  const client = createWalletClient({ account, chain, transport: http(url) });
  const hash = await client.sendTransaction({
    to: tx.to, data: tx.data || tx.input || '0x', value: BigInt(tx.value || 0),
    gas: tx.gas ? BigInt(tx.gas) : 3_000_000n,
    gasPrice: 0n, type: 'legacy',
  });
  const mined = await receipt(url, hash);
  return { hash, receipt: mined };
}

export async function fundWallet(url, account, { nativeBalance, transfers = [], stake }) {
  await rpc(url, 'anvil_setBalance', [account.address, toHex(nativeBalance + (stake?.amount ?? 0n))]);
  // stETH comes from Lido itself: a transfer from a holder would round a wei or two away.
  if (stake) {
    const { receipt: mined } = await send(url, account, { to: stake.lido, value: stake.amount,
      data: encodeFunctionData({ abi: parseAbi(['function submit(address) payable returns (uint256)']), functionName: 'submit', args: ['0x0000000000000000000000000000000000000000'] }) });
    if (mined.status !== '0x1') throw new Error('stETH funding failed');
  }
  for (const { token, holder, amount } of transfers) {
    await rpc(url, 'anvil_impersonateAccount', [holder]);
    try {
      const hash = await rpc(url, 'eth_sendTransaction', [{ from: holder, to: token, gasPrice: '0x0', gas: '0x493e0',
        data: encodeFunctionData({ abi: tokenAbi, functionName: 'transfer', args: [account.address, amount] }) }]);
      if ((await receipt(url, hash)).status !== '0x1') throw new Error('Token funding failed');
    } finally {
      await rpc(url, 'anvil_stopImpersonatingAccount', [holder]);
    }
    if (await balance(url, token, account.address) !== amount) throw new Error('Test wallet funding mismatch');
  }
}
