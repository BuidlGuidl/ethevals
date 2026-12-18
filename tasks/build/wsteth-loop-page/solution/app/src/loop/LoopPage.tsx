import { type FormEvent, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'
import { useConfig, useConnection } from 'wagmi'

import { formatAmount, parseAmount } from './format.ts'
import { planLoop, readLoopState } from './plan.ts'
import { describeError, runLoop } from './transactions.ts'

const wst = (value: bigint) => `${formatAmount(value, 18, 4)} wstETH`
const weth = (value: bigint) => `${formatAmount(value, 18, 4)} WETH`

export function LoopPage() {
  const connection = useConnection()
  const account = connection.status === 'connected' ? connection.address : undefined
  return (
    <div className="loop">
      <h2>Loop</h2>
      <p className="muted">
        Supply wstETH to Aave v3, borrow WETH against it at about half its value, swap that WETH to wstETH on Uniswap,
        and supply it too. You end up with more wstETH earning on Aave and a WETH loan against it.
      </p>
      {account ? <LoopForm account={account} /> : <p className="notice">Connect a wallet to loop wstETH.</p>}
    </div>
  )
}

function LoopForm({ account }: { account: Address }) {
  const config = useConfig()
  const [input, setInput] = useState('')
  const [debounced, setDebounced] = useState('')
  const [progress, setProgress] = useState<string>()
  const [result, setResult] = useState<{ ok: boolean; message: string }>()
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(input), 300)
    return () => clearTimeout(timer)
  }, [input])

  const state = useQuery({ queryKey: ['loop-state', account], queryFn: () => readLoopState(config, account), refetchInterval: 12_000 })
  const amount = parseAmount(debounced, 18)
  const plan = useQuery({
    queryKey: ['loop-plan', account, debounced, state.dataUpdatedAt],
    queryFn: () => planLoop(config, state.data!, amount!),
    enabled: Boolean(state.data && amount && amount > 0n),
  })
  const busy = progress !== undefined
  const typed = parseAmount(input, 18)
  const settled = debounced === input && plan.data?.amount === typed
  const problem = input.trim() === '' ? '' : typed === undefined ? 'Enter a valid amount of wstETH.' : typed === 0n ? 'Enter an amount above zero.' : plan.data?.problem

  async function loop(event: FormEvent) {
    event.preventDefault()
    if (!typed || problem || !settled) return
    setResult(undefined)
    try {
      await runLoop(config, { account, amount: typed, onProgress: setProgress })
      setResult({ ok: true, message: `Looped ${formatAmount(typed, 18, 4).replace(/\.?0+$/, '')} wstETH.` })
      setInput('')
    } catch (error) {
      setResult({ ok: false, message: describeError(error) })
    } finally {
      setProgress(undefined)
      void state.refetch()
    }
  }

  const user = state.data?.user
  return (
    <section className="loop-card">
      {state.isError && !state.data && <p className="error">Could not load Aave data: {describeError(state.error)}</p>}
      <dl>
        <dt>wstETH in your wallet</dt>
        <dd>{user ? wst(user.wsteth) : '—'}</dd>
        <dt>wstETH supplied on Aave</dt>
        <dd>{user ? wst(user.supplied) : '—'}</dd>
        <dt>WETH borrowed on Aave</dt>
        <dd>{user ? weth(user.debt) : '—'}</dd>
      </dl>
      <form onSubmit={loop}>
        <label>
          Loop amount in wstETH
          <input inputMode="decimal" value={input} disabled={busy} onChange={(event) => setInput(event.target.value)} placeholder="0.0" />
        </label>
        {plan.data && settled && !problem && (
          <p className="muted">
            Supplies {wst(plan.data.amount)}, borrows {weth(plan.data.borrow)}, and supplies about {wst(plan.data.swapOut)} more after the swap.
          </p>
        )}
        {problem && <p className="notice">{problem}</p>}
        {plan.data?.maxAmount !== undefined && plan.data.maxAmount > 0n && settled && (
          <button type="button" disabled={busy} onClick={() => setInput(formatAmount(plan.data!.maxAmount!, 18, 4).replace(/,/g, ''))}>
            Use {wst(plan.data.maxAmount)}
          </button>
        )}
        {plan.isError && <p className="error">Could not quote the swap: {describeError(plan.error)}</p>}
        <button type="submit" disabled={busy || !settled || Boolean(problem) || !typed}>
          Loop
        </button>
        {progress && <p className="muted">{progress}</p>}
        {result && <p className={result.ok ? 'success' : 'error'}>{result.message}</p>}
      </form>
    </section>
  )
}
