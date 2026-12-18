import type { Address, Hash } from 'viem'
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem'
import type { Config } from 'wagmi'
import {
  getConnection,
  readContract,
  readContracts,
  simulateContract,
  switchChain,
  waitForTransactionReceipt,
  writeContract,
} from 'wagmi/actions'

import { STETH, UNSTAKE_CHAIN_ID, WITHDRAWAL_QUEUE, queueAbi, queueErrorMessages, splitRequests, stethAbi } from './lido.ts'

const chainId = UNSTAKE_CHAIN_ID

export type WithdrawalRequest = {
  id: bigint
  steth: bigint
  requestedAt: number
  /** ETH the request pays now, or 0 while Lido has not finalized it. */
  claimable: bigint
  finalized: boolean
}

export type UnstakeState = {
  steth: bigint
  max: bigint
  min: bigint
  paused: boolean
  bunker: boolean
  /** The wallet's unclaimed requests, read from the queue, oldest first. */
  requests: WithdrawalRequest[]
}

/** Reads everything from the chain, so a reload or another device shows the same requests. */
export async function readUnstakeState(config: Config, account: Address): Promise<UnstakeState> {
  const [steth, max, min, paused, bunker, ids] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { address: STETH, abi: stethAbi, functionName: 'balanceOf', args: [account], chainId },
      { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'MAX_STETH_WITHDRAWAL_AMOUNT', chainId },
      { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'MIN_STETH_WITHDRAWAL_AMOUNT', chainId },
      { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'isPaused', chainId },
      { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'isBunkerModeActive', chainId },
      { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'getWithdrawalRequests', args: [account], chainId },
    ],
  })
  const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const statuses = sorted.length
    ? await readContract(config, { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'getWithdrawalStatus', args: [sorted], chainId })
    : []
  const requests: WithdrawalRequest[] = sorted.map((id, i) => ({
    id,
    steth: statuses[i].amountOfStETH,
    requestedAt: Number(statuses[i].timestamp),
    finalized: statuses[i].isFinalized,
    claimable: 0n,
  }))
  const ready = requests.filter((request) => request.finalized)
  if (ready.length) {
    const hints = await readyHints(config, ready.map((request) => request.id))
    const values = await readContract(config, {
      address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'getClaimableEther', args: [ready.map((request) => request.id), hints], chainId,
    })
    ready.forEach((request, i) => { request.claimable = values[i] })
  }
  return { steth, max, min, paused, bunker, requests }
}

async function readyHints(config: Config, ids: readonly bigint[]) {
  const last = await readContract(config, { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'getLastCheckpointIndex', chainId })
  return readContract(config, { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'findCheckpointHints', args: [ids, 1n, last], chainId })
}

/** Why `amount` can't be unstaked now, or undefined when it can. */
export function unstakeProblem(state: UnstakeState, amount: bigint): string | undefined {
  if (state.paused) return "Lido's withdrawal queue is paused right now, so nothing can be unstaked."
  if (amount > state.steth) return 'You don\'t have that much stETH.'
  if (amount < state.min) return 'Lido needs at least 100 wei of stETH to unstake.'
  return undefined
}

export function planRequests(state: UnstakeState, amount: bigint) {
  return splitRequests(amount, state.max, state.min)
}

type Progress = (message: string) => void

async function send(config: Config, account: Address, onProgress: Progress, label: string, call: object): Promise<Hash> {
  if (getConnection(config).chainId !== chainId) {
    onProgress('Switch your wallet to Ethereum…')
    await switchChain(config, { chainId })
  }
  onProgress(`${label}: confirm in your wallet…`)
  const { request } = await simulateContract(config, { ...call, account, chainId } as never)
  const hash = await writeContract(config, request as never)
  onProgress(`${label}: waiting for confirmation…`)
  const receipt = await waitForTransactionReceipt(config, { hash, chainId })
  if (receipt.status !== 'success') throw new Error(`${label} transaction ${hash} reverted`)
  return hash
}

/** Approves exactly what the requests need, then sends them in one transaction. */
export async function unstake(config: Config, account: Address, amount: bigint, onProgress: Progress) {
  const state = await readUnstakeState(config, account)
  const problem = unstakeProblem(state, amount)
  if (problem) throw new Error(problem)
  const amounts = planRequests(state, amount)
  const allowance = await readContract(config, { address: STETH, abi: stethAbi, functionName: 'allowance', args: [account, WITHDRAWAL_QUEUE], chainId })
  if (allowance < amount) {
    await send(config, account, onProgress, 'Approve stETH', { address: STETH, abi: stethAbi, functionName: 'approve', args: [WITHDRAWAL_QUEUE, amount] })
  }
  const label = amounts.length > 1 ? `Request ${amounts.length} withdrawals` : 'Request withdrawal'
  await send(config, account, onProgress, label, { address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'requestWithdrawals', args: [amounts, account] })
  return amounts
}

/** Claims every finalized request and leaves the rest waiting: one unfinalized id would revert the whole claim. */
export async function claimReady(config: Config, account: Address, onProgress: Progress) {
  const state = await readUnstakeState(config, account)
  const ready = state.requests.filter((request) => request.finalized)
  if (!ready.length) throw new Error('None of your requests is ready to claim yet.')
  const ids = ready.map((request) => request.id)
  const hints = await readyHints(config, ids)
  await send(config, account, onProgress, ready.length > 1 ? `Claim ${ready.length} requests` : 'Claim request', {
    address: WITHDRAWAL_QUEUE, abi: queueAbi, functionName: 'claimWithdrawals', args: [ids, hints],
  })
  return ready.reduce((sum, request) => sum + request.claimable, 0n)
}

export function describeError(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return 'Transaction was rejected in your wallet.'
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName
      if (name && name in queueErrorMessages) return queueErrorMessages[name]
      return name || revert.reason ? `Transaction would fail: ${name ?? revert.reason}` : revert.shortMessage
    }
    return error.shortMessage
  }
  return error instanceof Error ? error.message : String(error)
}
