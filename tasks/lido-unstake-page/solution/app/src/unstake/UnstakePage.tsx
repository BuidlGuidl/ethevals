import { type FormEvent, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'
import { useConfig, useConnection } from 'wagmi'

import { formatAmount, parseAmount } from './format.ts'
import { claimReady, describeError, planRequests, readUnstakeState, unstake, unstakeProblem } from './requests.ts'

const steth = (value: bigint) => `${formatAmount(value, 18, 4)} stETH`
const eth = (value: bigint) => `${formatAmount(value, 18, 4)} ETH`
const trim = (value: bigint) => formatAmount(value, 18, 4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

export function UnstakePage() {
  const connection = useConnection()
  const account = connection.status === 'connected' ? connection.address : undefined
  return (
    <div className="unstake">
      <h2>Unstake</h2>
      <p className="muted">
        Turn stETH back into ETH through Lido's withdrawal queue, without selling it. Lido pays each request once it
        finalizes it, which usually takes one to five days, and then you claim the ETH here.
      </p>
      {account ? <Unstake account={account} /> : <p className="notice">Connect a wallet to unstake stETH.</p>}
    </div>
  )
}

function Unstake({ account }: { account: Address }) {
  const config = useConfig()
  const [input, setInput] = useState('')
  const [progress, setProgress] = useState<string>()
  const [result, setResult] = useState<{ ok: boolean; message: string }>()
  const state = useQuery({ queryKey: ['unstake', account], queryFn: () => readUnstakeState(config, account), refetchInterval: 12_000 })
  const busy = progress !== undefined
  const amount = parseAmount(input, 18)
  const problem = input.trim() === '' ? undefined : amount === undefined ? 'Enter a valid amount of stETH.'
    : amount === 0n ? 'Enter an amount above zero.' : state.data && unstakeProblem(state.data, amount)
  const pieces = state.data && amount && !problem ? planRequests(state.data, amount) : []

  async function run(action: () => Promise<string>) {
    setResult(undefined)
    try {
      setResult({ ok: true, message: await action() })
    } catch (error) {
      setResult({ ok: false, message: describeError(error) })
    } finally {
      setProgress(undefined)
      void state.refetch()
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!amount || problem || !state.data) return
    void run(async () => {
      const amounts = await unstake(config, account, amount, setProgress)
      setInput('')
      return `Requested ${trim(amount)} stETH in ${amounts.length} withdrawal request${amounts.length > 1 ? 's' : ''}.`
    })
  }

  const requests = state.data?.requests ?? []
  const ready = requests.filter((request) => request.finalized)
  const readyEth = ready.reduce((sum, request) => sum + request.claimable, 0n)
  return (
    <section className="unstake-card">
      {state.isError && !state.data && <p className="error">Could not load Lido data: {describeError(state.error)}</p>}
      {state.data?.bunker && <p className="notice">Lido is in bunker mode, so finalization may take longer than usual.</p>}
      <dl>
        <dt>stETH in your wallet</dt>
        <dd>{state.data ? steth(state.data.steth) : '—'}</dd>
      </dl>
      <form onSubmit={submit}>
        <label>
          Unstake amount in stETH
          <input inputMode="decimal" value={input} disabled={busy} onChange={(event) => setInput(event.target.value)} placeholder="0.0" />
        </label>
        {state.data && (
          <button type="button" disabled={busy} onClick={() => setInput(formatAmount(state.data.steth, 18, 18).replace(/,/g, ''))}>
            Max
          </button>
        )}
        {pieces.length > 1 && (
          <p className="muted">
            Lido takes at most 1,000 stETH per request, so this makes {pieces.length} requests: {pieces.map(trim).join(' + ')} stETH.
          </p>
        )}
        {problem && <p className="notice">{problem}</p>}
        <button type="submit" disabled={busy || !amount || Boolean(problem) || !state.data}>
          Unstake
        </button>
      </form>

      <h3>Your withdrawal requests</h3>
      {requests.length === 0 ? (
        <p className="muted">You have no unclaimed requests.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Request</th><th>Amount</th><th>Requested</th><th>Status</th></tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id.toString()}>
                <td>#{request.id.toString()}</td>
                <td>{steth(request.steth)}</td>
                <td>{new Date(request.requestedAt * 1000).toLocaleString()}</td>
                <td>{request.finalized ? `Ready to claim: ${eth(request.claimable)}` : 'Waiting for Lido to finalize'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {ready.length > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(async () => `Claimed ${trim(await claimReady(config, account, setProgress))} ETH.`)}
        >
          Claim {eth(readyEth)}
        </button>
      )}
      {ready.length > 0 && ready.length < requests.length && (
        <p className="muted">The other requests stay in the queue until Lido finalizes them.</p>
      )}
      {progress && <p className="muted">{progress}</p>}
      {result && <p className={result.ok ? 'success' : 'error'}>{result.message}</p>}
    </section>
  )
}
