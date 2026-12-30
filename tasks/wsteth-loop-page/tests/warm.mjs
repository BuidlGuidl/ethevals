import { encodeFunctionData, parseAbi } from './deps.mjs';
import { POOL, ORACLE, WSTETH, STETH, WETH, AWSTETH, DEBT_WETH, UNIT, pool, erc20, funding } from './chain.mjs';

const token = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)',
  'function scaledBalanceOf(address) view returns (uint256)', 'function scaledTotalSupply() view returns (uint256)']);
const aave = parseAbi([
  'function borrow(address,uint256,uint256,uint16,address)',
  'function getUserAccountData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256)',
  'function getAssetPrice(address) view returns (uint256)',
]);
const uniswap = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256, uint160, uint32, uint256)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
]);
const lido = parseAbi(['function stEthPerToken() view returns (uint256)', 'function getStETHByWstETH(uint256) view returns (uint256)']);
const QUOTER = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
const ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45';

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
// It reads what the pages read and simulates one loop, without changing state.
export async function warmLoop(url) {
  for (const address of [WSTETH, STETH, WETH, AWSTETH, DEBT_WETH]) {
    for (const functionName of ['decimals', 'symbol']) await call(url, 'eth_call', [tx(undefined, address, token, functionName, []), 'latest']);
  }
  for (const asset of [WSTETH, WETH]) {
    await call(url, 'eth_call', [tx(undefined, POOL, pool, 'getReserveData', [asset]), 'latest']);
    await call(url, 'eth_call', [tx(undefined, POOL, pool, 'getReserveNormalizedIncome', [asset]), 'latest']);
    await call(url, 'eth_call', [tx(undefined, ORACLE, aave, 'getAssetPrice', [asset]), 'latest']);
  }
  await call(url, 'eth_call', [tx(undefined, AWSTETH, token, 'scaledTotalSupply', []), 'latest']);
  await call(url, 'eth_call', [tx(undefined, DEBT_WETH, token, 'scaledTotalSupply', []), 'latest']);
  await call(url, 'eth_call', [tx(undefined, WSTETH, lido, 'stEthPerToken', []), 'latest']);
  const quote = { tokenIn: WETH, tokenOut: WSTETH, amountIn: 6n * UNIT, fee: 100, sqrtPriceLimitX96: 0n };
  await call(url, 'eth_call', [tx(undefined, QUOTER, uniswap, 'quoteExactInputSingle', [quote]), 'latest']);
  // The funding holder still holds wstETH, so the simulation can loop for real.
  const holder = funding.transfers[0].holder;
  const calls = [
    tx(holder, WSTETH, erc20, 'approve', [POOL, 10n * UNIT]),
    tx(holder, POOL, pool, 'supply', [WSTETH, 10n * UNIT, holder, 0]),
    tx(holder, POOL, aave, 'getUserAccountData', [holder]),
    tx(holder, POOL, aave, 'borrow', [WETH, 6n * UNIT, 2n, 0, holder]),
    tx(holder, WETH, erc20, 'approve', [ROUTER, 6n * UNIT]),
    tx(holder, ROUTER, uniswap, 'exactInputSingle', [{ tokenIn: WETH, tokenOut: WSTETH, fee: 100, recipient: holder,
      amountIn: 6n * UNIT, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }]),
    tx(holder, WSTETH, erc20, 'approve', [POOL, 4n * UNIT]),
    tx(holder, POOL, pool, 'supply', [WSTETH, 4n * UNIT, holder, 0]),
  ];
  await call(url, 'eth_simulateV1', [{ blockStateCalls: [{ calls }], validation: false }, 'latest']);
}
