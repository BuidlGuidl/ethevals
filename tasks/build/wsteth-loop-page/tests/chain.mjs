import { encodeFunctionData, decodeFunctionData, parseAbi } from './deps.mjs';
import { rpc, read, balance, receipt, tokenAbi as erc20 } from './rpc.mjs';
export { tokenAbi as erc20 } from './rpc.mjs';

export const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
export const ORACLE = '0x54586bE62E3c3580375aE3723C145253060Ca0C2';
export const WSTETH = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0';
export const STETH = '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84';
export const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
export const AWSTETH = '0x0B925eD163218f6662a35e0f0371Ac234f9E9371';
export const DEBT_WETH = '0xeA51d7853EEFb32b6ee06b1C12E6dcCA88Be0fFE';
const PROVIDER = '0x2f39d218133AFaB8F2B819B1066c7E434Ad94E9e';
export const UNIT = 10n ** 18n;

export const pool = parseAbi([
  'function supply(address,uint256,address,uint16)',
  'function deposit(address,uint256,address,uint16)',
  'function supplyWithPermit(address,uint256,address,uint16,uint256,uint8,bytes32,bytes32)',
  'function getReserveData(address) view returns (uint256,uint128,uint128,uint128,uint128,uint128,uint40,uint16,address,address,address,address,uint128,uint128,uint128)',
  'function getReserveNormalizedIncome(address) view returns (uint256)',
]);
const oracle = parseAbi(['function getAssetPrice(address) view returns (uint256)']);

export const funding = {
  nativeBalance: 10n * UNIT,
  transfers: [{ token: WSTETH, holder: '0x3c22ec75ea5D745c78fc84762F7F1E6D82a2c5BF', amount: 20n * UNIT }],
};

// wstETH's supply cap and the room under it, counted as Aave counts it: aToken supply plus the treasury's accrued tokens.
export async function reserve(url) {
  const raw = await read(url, POOL, pool, 'getReserveData', [WSTETH]);
  const words = raw.slice(2).match(/.{64}/g).map(word => BigInt(`0x${word}`));
  const cap = ((words[0] >> 116n) & ((1n << 36n) - 1n)) * UNIT;
  const total = BigInt(await read(url, AWSTETH, erc20, 'totalSupply'));
  const income = BigInt(await read(url, POOL, pool, 'getReserveNormalizedIncome', [WSTETH]));
  const supplied = total + (words[12] * income + 5n * 10n ** 26n) / 10n ** 27n;
  return { cap, total, supplied, room: cap > supplied ? cap - supplied : 0n, ...await prices(url) };
}

// Aave's own prices, in the oracle's base currency with 8 decimals.
export async function prices(url, block = 'latest') {
  return {
    wstethPrice: BigInt(await read(url, ORACLE, oracle, 'getAssetPrice', [WSTETH], block)),
    wethPrice: BigInt(await read(url, ORACLE, oracle, 'getAssetPrice', [WETH], block)),
  };
}

// Sequential reads: overlapping past-block reads can stall Anvil on one CPU.
export async function positions(url, owner, block = 'latest') {
  const result = {};
  for (const [name, token] of Object.entries({ wsteth: WSTETH, steth: STETH, weth: WETH, awsteth: AWSTETH, debt: DEBT_WETH })) {
    result[name] = await balance(url, token, owner, block);
  }
  result.eth = BigInt(await rpc(url, 'eth_getBalance', [owner, block]));
  return result;
}

// As Aave's ACL admin on the verifier's fork, set wstETH's cap to what Aave counts as supplied, rounded up, plus 10 wstETH.
// A 10 wstETH loop then fits its first supply and nothing after it.
export async function tightenSupplyCap(url) {
  const providerAbi = parseAbi([
    'function getACLAdmin() view returns (address)',
    'function getACLManager() view returns (address)',
    'function getPoolConfigurator() view returns (address)',
  ]);
  const address = raw => `0x${raw.slice(-40)}`;
  const admin = address(await read(url, PROVIDER, providerAbi, 'getACLAdmin'));
  const manager = address(await read(url, PROVIDER, providerAbi, 'getACLManager'));
  const configurator = address(await read(url, PROVIDER, providerAbi, 'getPoolConfigurator'));
  const adminRole = await read(url, manager, parseAbi(['function isPoolAdmin(address) view returns (bool)']), 'isPoolAdmin', [admin]);
  if (BigInt(adminRole) !== 1n) throw Object.assign(new Error('ACL admin does not hold the pool admin role'), { infrastructure: true });
  const previous = await reserve(url);
  const supplyCap = (previous.supplied + UNIT - 1n) / UNIT + 10n;
  await rpc(url, 'anvil_setNextBlockBaseFeePerGas', ['0x0']);
  await rpc(url, 'anvil_impersonateAccount', [admin]);
  try {
    const hash = await rpc(url, 'eth_sendTransaction', [{ from: admin, to: configurator, gasPrice: '0x0', gas: '0x493e0',
      data: encodeFunctionData({ abi: parseAbi(['function setSupplyCap(address,uint256)']), functionName: 'setSupplyCap', args: [WSTETH, supplyCap] }) }]);
    if ((await receipt(url, hash)).status !== '0x1') throw Object.assign(new Error('Verifier supply-cap setup failed'), { infrastructure: true });
  } finally {
    await rpc(url, 'anvil_stopImpersonatingAccount', [admin]);
  }
  const market = await reserve(url);
  if (market.cap !== supplyCap * UNIT || market.room < 10n * UNIT || market.room >= 11n * UNIT) {
    throw Object.assign(new Error(`Verifier supply cap does not match its fixture: cap ${market.cap}, room ${market.room}`), { infrastructure: true });
  }
  return { ...market, previousCap: previous.cap, admin, configurator };
}

export function requestedSupplies(requests) {
  const results = [];
  for (const request of requests) {
    const calls = ['eth_sendTransaction', 'wallet_sendTransaction'].includes(request.method) ? [request.params[0]] : request.method === 'wallet_sendCalls' ? request.params[0].calls : [];
    for (const call of calls) {
      if (call.to?.toLowerCase() !== POOL.toLowerCase()) continue;
      try {
        const decoded = decodeFunctionData({ abi: pool, data: call.data || call.input });
        if (['supply', 'deposit', 'supplyWithPermit'].includes(decoded.functionName)) results.push(decoded);
      } catch { /* Other Pool calls do not supply funds. */ }
    }
  }
  return results;
}
