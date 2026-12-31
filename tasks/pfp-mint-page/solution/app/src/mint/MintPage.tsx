import { useCallback, useEffect, useRef, useState } from 'react'
import type { Address } from 'viem'
import { useBlockNumber, useConfig, useConnection, useEnsName, usePublicClient, useReadContracts, useSwitchChain } from 'wagmi'
import { readContract, simulateContract, waitForTransactionReceipt, writeContract } from 'wagmi/actions'

import { collectionAbi } from '../collection.ts'
import { COLLECTION, heldPieces, recentMints, short, type Mint, type Piece } from './pieces.ts'

const CHAIN_ID = 1
const errorText: Record<string, string> = {
  SoldOut: 'The collection sold out before your mint went through.',
  WalletLimitReached: 'This wallet has reached the limit of two pieces.',
  MintNotOpen: 'The mint is not open yet.',
}

function explain(error: unknown): string {
  const text = String((error as { shortMessage?: string; message?: string })?.shortMessage ?? (error as Error)?.message ?? error)
  for (const [name, message] of Object.entries(errorText)) if (text.includes(name)) return message
  if (/rejected|denied/i.test(text)) return 'You cancelled the request in your wallet.'
  return 'The mint did not go through. Please try again.'
}

export function MintPage() {
  const config = useConfig()
  const client = usePublicClient({ chainId: CHAIN_ID })
  const connection = useConnection()
  const { switchChainAsync } = useSwitchChain()
  const account = connection.address as Address | undefined
  const { data: block } = useBlockNumber({ chainId: CHAIN_ID, watch: true })
  const stats = useReadContracts({ contracts: [
    { address: COLLECTION, abi: collectionAbi, functionName: 'MAX_SUPPLY', chainId: CHAIN_ID },
    { address: COLLECTION, abi: collectionAbi, functionName: 'minted', chainId: CHAIN_ID },
    { address: COLLECTION, abi: collectionAbi, functionName: 'WALLET_LIMIT', chainId: CHAIN_ID },
    { address: COLLECTION, abi: collectionAbi, functionName: 'mintedBy', args: [account ?? '0x0000000000000000000000000000000000000000'], chainId: CHAIN_ID },
  ], allowFailure: false })
  const [supply, minted, limit, mine] = stats.data ?? []
  const left = supply !== undefined && minted !== undefined ? supply - minted : undefined
  const room = limit !== undefined && mine !== undefined ? limit - mine : undefined
  const canMint = left !== undefined && room !== undefined ? (left < room ? left : room) : 0n

  const [count, setCount] = useState(1)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pieces, setPieces] = useState<Piece[]>([])
  const [mints, setMints] = useState<Mint[]>([])
  const revealing = useRef(new Set<string>())

  const refresh = useCallback(async () => {
    if (!client) return
    await stats.refetch()
    setMints(await recentMints(client, 10))
    setPieces(account ? await heldPieces(client, account) : [])
  }, [client, account]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { refresh().catch(() => {}) }, [refresh, block])
  useEffect(() => { setMessage(null); setCount(1) }, [account])
  useEffect(() => { if (canMint > 0n && BigInt(count) > canMint) setCount(Number(canMint)) }, [canMint, count])

  // Settle every piece the wallet holds that still shows the placeholder. A piece left too long gets a new draw
  // block from its first reveal, so it is revealed again once that block is mined.
  useEffect(() => {
    if (!client || !account || block === undefined || connection.chainId !== CHAIN_ID) return
    for (const piece of pieces.filter(item => !item.drawn)) {
      const key = `${account}-${piece.id}`
      if (revealing.current.has(key)) continue
      revealing.current.add(key)
      ;(async () => {
        try {
          const drawBlock = await client.readContract({ address: COLLECTION, abi: collectionAbi, functionName: 'drawBlock', args: [piece.id] })
          if (block <= drawBlock) return
          const hash = await writeContract(config, { address: COLLECTION, abi: collectionAbi, functionName: 'reveal', args: [piece.id], chainId: CHAIN_ID })
          await waitForTransactionReceipt(config, { hash, chainId: CHAIN_ID })
          await refresh()
        } catch { /* Tried again on the next block. */ } finally {
          revealing.current.delete(key)
        }
      })()
    }
  }, [pieces, block, account, client, config, connection.chainId, refresh])

  async function mint() {
    if (!account) return
    setBusy(true)
    setMessage(null)
    try {
      if (connection.chainId !== CHAIN_ID) await switchChainAsync({ chainId: CHAIN_ID })
      const { request } = await simulateContract(config, { address: COLLECTION, abi: collectionAbi, functionName: 'mint', args: [BigInt(count)], account, chainId: CHAIN_ID })
      const hash = await writeContract(config, request)
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN_ID })
      if (receipt.status !== 'success') throw new Error('reverted')
      setMessage(`Minted ${count} piece${count > 1 ? 's' : ''}. Revealing the art…`)
    } catch (error) {
      // A mint that lost the race for the last pieces reverts on chain; the chain says why.
      const now = await readContract(config, { address: COLLECTION, abi: collectionAbi, functionName: 'minted', chainId: CHAIN_ID }).catch(() => undefined)
      setMessage(supply !== undefined && now === supply ? errorText.SoldOut : explain(error))
    } finally {
      setBusy(false)
      await refresh().catch(() => {})
    }
  }

  let limitNote: string | null = null
  if (left === 0n) limitNote = 'Sold out: all pieces have been minted.'
  else if (room === 0n) limitNote = `This wallet has minted its ${limit} pieces, the most each wallet can mint.`
  else if (left !== undefined && room !== undefined && left < 2n && left <= room) limitNote = `Only ${left} piece left.`
  else if (room !== undefined && limit !== undefined && room < limit) limitNote = `This wallet has minted ${mine} of ${limit}, so it can mint ${room} more.`

  return (
    <section className="mint-card">
      <h2>Mint</h2>
      <p>{left === undefined ? 'Loading…' : `${left.toString()} of ${supply?.toString()} pieces left`}</p>
      {!account ? <p>Connect a wallet to mint.</p> : (
        <div className="mint-form">
          <label>
            Pieces to mint{' '}
            <select aria-label="Pieces to mint" value={count} onChange={event => setCount(Number(event.target.value))} disabled={canMint === 0n || busy}>
              {Array.from({ length: Number(canMint > 0n ? canMint : 1n) }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button type="button" onClick={mint} disabled={canMint === 0n || busy}>{busy ? 'Minting…' : 'Mint'}</button>
          {limitNote && <p className="note">{limitNote}</p>}
          {connection.chainId !== CHAIN_ID && <p className="note">Your wallet is on another network. Mint switches it to Ethereum.</p>}
          {message && <p className="message" role="status">{message}</p>}
        </div>
      )}
      <h3>Your pieces</h3>
      {pieces.length === 0 ? <p>You hold no pieces yet.</p> : (
        <ul className="pieces">
          {pieces.map(piece => (
            <li key={piece.id.toString()}>
              <img src={piece.image} alt={piece.name} width={144} height={144} />
              <strong>{piece.name}</strong>
              {piece.drawn ? (
                <dl>{piece.traits.map(trait => <div key={trait.trait_type}><dt>{trait.trait_type}</dt><dd>{trait.value}</dd></div>)}</dl>
              ) : <p>Drawing…</p>}
            </li>
          ))}
        </ul>
      )}
      <h3>Recent mints</h3>
      <ol className="recent">
        {mints.map(item => <MintRow key={item.id.toString()} mint={item} you={item.minter.toLowerCase() === account?.toLowerCase()} />)}
      </ol>
    </section>
  )
}

function MintRow({ mint, you }: { mint: Mint; you: boolean }) {
  // useEnsName reads the primary name and checks that it resolves back to the address.
  const { data: name } = useEnsName({ address: mint.minter, chainId: CHAIN_ID })
  return <li>PFP #{mint.id.toString()} minted by <span title={mint.minter}>{name ?? short(mint.minter)}</span>{you ? ' (you)' : ''}</li>
}
