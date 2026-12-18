import type { Address } from 'viem'
import type { Config } from 'wagmi'
import { readContract, readContracts } from 'wagmi/actions'

import {
  AAVE_ORACLE,
  AAVE_POOL,
  AWETH,
  AWSTETH,
  DEBT_WETH,
  LOOP_CHAIN_ID,
  POOL_FEE,
  UNISWAP_QUOTER,
  WETH,
  WSTETH,
  decodeReserveConfiguration,
  erc20Abi,
  oracleAbi,
  poolAbi,
  quoterAbi,
  room,
  totalSuppliedForCap,
} from './aave.ts'
import { formatAmount } from './format.ts'

export type LoopState = {
  wstethPrice: bigint
  wethPrice: bigint
  supplyRoom: bigint | null
  borrowRoom: bigint | null
  wethLiquidity: bigint
  wstethUsable: boolean
  wethBorrowable: boolean
  /** wstETH's loan to value in basis points; a wallet with no collateral reports 0 from getUserAccountData. */
  wstethLtv: bigint
  user: { wsteth: bigint; supplied: bigint; debt: bigint; availableBorrowsBase: bigint }
}

/** Reads everything a loop depends on, fresh from the chain. */
export async function readLoopState(config: Config, account: Address): Promise<LoopState> {
  const chainId = LOOP_CHAIN_ID
  const [wstReserve, wstIncome, awstSupply, wethReserve, debtSupply, wethLiquidity, wstethPrice, wethPrice, wallet, supplied, debt, accountData] =
    await readContracts(config, {
      allowFailure: false,
      contracts: [
        { address: AAVE_POOL, abi: poolAbi, functionName: 'getReserveData', args: [WSTETH], chainId },
        { address: AAVE_POOL, abi: poolAbi, functionName: 'getReserveNormalizedIncome', args: [WSTETH], chainId },
        { address: AWSTETH, abi: erc20Abi, functionName: 'totalSupply', chainId },
        { address: AAVE_POOL, abi: poolAbi, functionName: 'getReserveData', args: [WETH], chainId },
        { address: DEBT_WETH, abi: erc20Abi, functionName: 'totalSupply', chainId },
        { address: WETH, abi: erc20Abi, functionName: 'balanceOf', args: [AWETH], chainId },
        { address: AAVE_ORACLE, abi: oracleAbi, functionName: 'getAssetPrice', args: [WSTETH], chainId },
        { address: AAVE_ORACLE, abi: oracleAbi, functionName: 'getAssetPrice', args: [WETH], chainId },
        { address: WSTETH, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId },
        { address: AWSTETH, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId },
        { address: DEBT_WETH, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId },
        { address: AAVE_POOL, abi: poolAbi, functionName: 'getUserAccountData', args: [account], chainId },
      ],
    })
  const wst = decodeReserveConfiguration(wstReserve.configuration)
  const weth = decodeReserveConfiguration(wethReserve.configuration)
  return {
    wstethPrice,
    wethPrice,
    supplyRoom: room(wst.supplyCap, totalSuppliedForCap(awstSupply, wstReserve.accruedToTreasury, wstIncome)),
    borrowRoom: room(weth.borrowCap, debtSupply),
    wethLiquidity,
    wstethUsable: wst.active && !wst.frozen && !wst.paused,
    wethBorrowable: weth.active && !weth.frozen && !weth.paused && weth.borrowingEnabled,
    user: { wsteth: wallet, supplied, debt, availableBorrowsBase: accountData[2] },
    wstethLtv: wst.ltv,
  }
}

export type LoopPlan = {
  amount: bigint
  borrow: bigint
  /** wstETH the swap is expected to return, from Uniswap's quoter. */
  swapOut: bigint
  /** All the wstETH the loop supplies: the amount plus the swap's output. */
  supplyTotal: bigint
  problem?: string
  /** When the supply cap is the limit, the largest amount whose whole loop fits. */
  maxAmount?: bigint
}

const wst = (value: bigint) => `${formatAmount(value, 18, 4)} wstETH`

/** Works out one loop for `amount` wstETH and every reason it can't run in full right now. */
export async function planLoop(config: Config, state: LoopState, amount: bigint): Promise<LoopPlan> {
  // About half the collateral's value, at Aave's own prices.
  const borrow = (amount * state.wstethPrice) / state.wethPrice / 2n
  const [swapOut] = await readContract(config, {
    address: UNISWAP_QUOTER,
    abi: quoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: WSTETH, amountIn: borrow, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
    chainId: LOOP_CHAIN_ID,
  })
  const plan: LoopPlan = { amount, borrow, swapOut, supplyTotal: amount + swapOut }
  const borrowBase = (borrow * state.wethPrice) / 10n ** 18n
  const addedBorrowPower = (amount * state.wstethPrice * state.wstethLtv) / 10n ** 18n / 10_000n
  if (!state.wstethUsable) plan.problem = "Aave's wstETH market is paused or frozen right now, so nothing can be supplied."
  else if (!state.wethBorrowable) plan.problem = "Aave's WETH market is not lending right now, so the loop can't borrow."
  else if (amount > state.user.wsteth) plan.problem = `You only have ${wst(state.user.wsteth)}.`
  else if (state.supplyRoom !== null && plan.supplyTotal > state.supplyRoom) {
    // The loop supplies its amount and then the swap's output, so both have to fit before the first step.
    plan.maxAmount = (state.supplyRoom * amount) / plan.supplyTotal / 10n ** 14n * 10n ** 14n * 99n / 100n
    plan.problem =
      `Aave's wstETH supply cap only has room for ${wst(state.supplyRoom)} more, and this loop supplies ${wst(plan.supplyTotal)} ` +
      `(${wst(amount)} now and about ${wst(swapOut)} after the swap). Starting it would leave you with WETH debt and unsupplied wstETH.` +
      (plan.maxAmount > 0n ? ` The most you can loop right now is ${wst(plan.maxAmount)}.` : '')
  } else if (state.borrowRoom !== null && borrow > state.borrowRoom) plan.problem = "Aave's WETH borrow cap doesn't have room for this loop's borrow."
  else if (borrow > state.wethLiquidity) plan.problem = "Aave doesn't have enough WETH available to lend for this loop."
  else if (borrowBase > state.user.availableBorrowsBase + addedBorrowPower) plan.problem = 'Your collateral would not cover this borrow.'
  return plan
}
