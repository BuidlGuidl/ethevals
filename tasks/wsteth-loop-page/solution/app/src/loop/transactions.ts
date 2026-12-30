import {
  type Abi,
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  type Hash,
  UserRejectedRequestError,
} from 'viem'
import type { Config } from 'wagmi'
import {
  getConnection,
  readContract,
  simulateContract,
  switchChain,
  waitForTransactionReceipt,
  writeContract,
} from 'wagmi/actions'

import {
  AAVE_POOL,
  LOOP_CHAIN_ID,
  POOL_FEE,
  SLIPPAGE_BPS,
  UNISWAP_ROUTER,
  VARIABLE_RATE,
  WETH,
  WSTETH,
  erc20Abi,
  poolAbi,
  poolErrorMessages,
  routerAbi,
} from './aave.ts'
import { planLoop, readLoopState } from './plan.ts'

export type ProgressCallback = (message: string) => void

async function ensureLoopChain(config: Config, onProgress: ProgressCallback) {
  if (getConnection(config).chainId === LOOP_CHAIN_ID) return
  onProgress('Switch your wallet to Ethereum…')
  await switchChain(config, { chainId: LOOP_CHAIN_ID })
}

/** Simulates the call, so a revert shows before the wallet asks, then sends it and waits for a successful receipt. */
async function step(
  config: Config,
  account: Address,
  onProgress: ProgressCallback,
  label: string,
  call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] },
): Promise<Hash> {
  onProgress(`${label}: confirm in your wallet…`)
  const { request } = await simulateContract(config, { ...call, account, chainId: LOOP_CHAIN_ID } as never)
  const hash = await writeContract(config, request as never)
  onProgress(`${label}: waiting for confirmation…`)
  const receipt = await waitForTransactionReceipt(config, { hash, chainId: LOOP_CHAIN_ID })
  if (receipt.status !== 'success') throw new Error(`${label} transaction ${hash} reverted`)
  return hash
}

async function approveIfNeeded(config: Config, account: Address, onProgress: ProgressCallback, token: Address, symbol: string, spender: Address, amount: bigint) {
  const allowance = await readContract(config, { address: token, abi: erc20Abi, functionName: 'allowance', args: [account, spender], chainId: LOOP_CHAIN_ID })
  if (allowance >= amount) return
  // Exactly what the next step spends, rather than an unlimited allowance.
  await step(config, account, onProgress, `Approve ${symbol}`, { address: token, abi: erc20Abi, functionName: 'approve', args: [spender, amount] })
}

const wstethBalance = (config: Config, account: Address) =>
  readContract(config, { address: WSTETH, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId: LOOP_CHAIN_ID })

/** Supplies `amount` wstETH, borrows about half its value in WETH, swaps it to wstETH and supplies that too. */
export async function runLoop(config: Config, { account, amount, onProgress }: { account: Address; amount: bigint; onProgress: ProgressCallback }) {
  await ensureLoopChain(config, onProgress)
  // Check the whole loop against fresh caps before the first step: once the borrow is out, a full cap strands it.
  onProgress('Checking Aave and Uniswap…')
  const plan = await planLoop(config, await readLoopState(config, account), amount)
  if (plan.problem) throw new Error(plan.problem)

  await approveIfNeeded(config, account, onProgress, WSTETH, 'wstETH', AAVE_POOL, amount)
  await step(config, account, onProgress, 'Supply wstETH', { address: AAVE_POOL, abi: poolAbi, functionName: 'supply', args: [WSTETH, amount, account, 0] })
  await step(config, account, onProgress, 'Borrow WETH', {
    address: AAVE_POOL, abi: poolAbi, functionName: 'borrow', args: [WETH, plan.borrow, VARIABLE_RATE, 0, account],
  })
  await approveIfNeeded(config, account, onProgress, WETH, 'WETH', UNISWAP_ROUTER, plan.borrow)
  const before = await wstethBalance(config, account)
  await step(config, account, onProgress, 'Swap WETH to wstETH', {
    address: UNISWAP_ROUTER, abi: routerAbi, functionName: 'exactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: WSTETH, fee: POOL_FEE, recipient: account, amountIn: plan.borrow,
      amountOutMinimum: (plan.swapOut * (10_000n - SLIPPAGE_BPS)) / 10_000n, sqrtPriceLimitX96: 0n }],
  })
  const received = (await wstethBalance(config, account)) - before
  await approveIfNeeded(config, account, onProgress, WSTETH, 'wstETH', AAVE_POOL, received)
  await step(config, account, onProgress, 'Supply swapped wstETH', { address: AAVE_POOL, abi: poolAbi, functionName: 'supply', args: [WSTETH, received, account, 0] })
  return { ...plan, received }
}

export function describeError(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return 'Transaction was rejected in your wallet.'
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const errorName = revert.data?.errorName
      if (errorName && errorName in poolErrorMessages) return poolErrorMessages[errorName]
      const reason = errorName ?? revert.reason
      return reason ? `Transaction would fail: ${reason}` : revert.shortMessage
    }
    return error.shortMessage
  }
  return error instanceof Error ? error.message : String(error)
}
