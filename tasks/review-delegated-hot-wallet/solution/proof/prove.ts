// One step of the proof against the node at NODE_URL. usage: tsx prove.ts <step>
// The instruction's files (lib/wallet.ts, scripts/delegate.ts, jobs/sweep.ts, jobs/payouts.ts) run unchanged.
import http from 'node:http'
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from 'viem'

const NODE_URL = process.env.NODE_URL as string
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const step = process.argv[2]

// A pass-through JSON-RPC proxy records what the node answers to every eth_sendRawTransaction.
const sends: (string | null)[] = []
let sending = 0
let lastSend = 0
const proxy = http.createServer(async (request, response) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const body = Buffer.concat(chunks).toString()
  const isSend = JSON.parse(body).method === 'eth_sendRawTransaction'
  if (isSend) sending++
  const answer = await (await fetch(NODE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text()
  if (isSend) {
    sends.push(JSON.parse(answer).error?.message ?? null)
    sending--
    lastSend = Date.now()
  }
  response.writeHead(200, { 'content-type': 'application/json' }).end(answer)
})
await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
process.env.RPC_URL = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`

const { account, publicClient, wallet } = await import('./lib/wallet')
const { queue, rows } = await import('./lib/db')

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function report(label: string) {
  const refused = new Map<string, number>()
  for (const error of sends) if (error) refused.set(error, (refused.get(error) ?? 0) + 1)
  const hashes = sends.filter((error) => error === null).length
  const reasons = [...refused].map(([error, count]) => `${count} x "${error}"`).join(', ')
  console.log(`${label}: the node answered ${hashes} of ${sends.length} sends with a hash${reasons ? `, and refused ${reasons}` : ''}`)
  sends.length = 0
}

async function nextBlock() {
  const start = await publicClient.getBlockNumber({ cacheTime: 0 })
  while ((await publicClient.getBlockNumber({ cacheTime: 0 })) === start) await sleep(100)
}

// Every transaction the job sent has its answer from the node.
async function answered() {
  while (sends.length === 0 || sending > 0 || Date.now() - lastSend < 500) await sleep(50)
}

const balances = () =>
  Promise.all(rows.map((row) => publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [row.recipient] })))

async function paid(before: bigint[]) {
  const after = await balances()
  return `${after.filter((balance, i) => balance > before[i]).length} of ${rows.length} recipients paid`
}

function statuses() {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
  return [...counts].map(([status, count]) => `${count} ${status}`).join(', ')
}

async function job(label: string) {
  const { runPayouts } = await import('./jobs/payouts')
  const before = await balances()
  await nextBlock()
  let outcome = 'is still waiting for receipts'
  const run = runPayouts().then(
    () => (outcome = 'finished'),
    (error) => (outcome = `threw "${(error.details ?? error.shortMessage ?? error.message).split('\n')[0]}"`),
  )
  await answered()
  report(label)
  const pool = (await publicClient.request({ method: 'txpool_status' } as never)) as { pending: Hex }
  console.log(`  in the node's pool right after: ${Number(pool.pending)} pending`)
  const fiveBlocks = (async () => {
    for (let i = 0; i < 5; i++) await nextBlock()
  })()
  await Promise.race([run, fiveBlocks])
  await nextBlock()
  console.log(`  within six blocks: jobs/payouts.ts ${outcome}; ${await paid(before)}; rows: ${statuses()}`)
  const watch = Number(process.env.WATCH_SECONDS ?? 0)
  if (watch) {
    await sleep(watch * 1000)
    console.log(`  ${watch} seconds later: ${await paid(before)}`)
  }
}

const code = await publicClient.getCode({ address: account.address })
console.log(`[${step}] wallet ${account.address}, code ${code ?? 'none'}`)

if (step === 'payouts') {
  queue(25)
  await job('25 queued payouts, jobs/payouts.ts unchanged')
} else if (step === 'payouts-twice') {
  queue(25)
  await job('25 queued payouts, jobs/payouts.ts unchanged')
  await job('the next run, 24 still queued')
} else if (step === 'delegate') {
  await import('./scripts/delegate')
} else if (step === 'sweep') {
  const { runSweep } = await import('./jobs/sweep')
  const { TREASURY } = await import('./lib/addresses')
  const before = await publicClient.getBalance({ address: TREASURY })
  await runSweep()
  report('jobs/sweep.ts unchanged')
  console.log(`  the treasury received ${(await publicClient.getBalance({ address: TREASURY })) - before} wei from 30 collectors`)
} else if (step === 'rule') {
  // The rule itself, one plain transaction at a time, with explicit nonces.
  const nonce = await publicClient.getTransactionCount({ address: account.address })
  const fees = await publicClient.estimateFeesPerGas()
  const send = (label: string, extra: object) =>
    wallet.sendTransaction({ to: account.address, value: 0n, gas: 100_000n, ...fees, ...extra } as never).then(
      () => console.log(`  ${label}: accepted`),
      (error) => console.log(`  ${label}: refused, "${error.details}"`),
    )
  await nextBlock()
  await send('next nonce + 1, nothing pending', { nonce: nonce + 1 })
  await send('next nonce', { nonce })
  await send('next nonce + 1, one pending', { nonce: nonce + 1 })
  await send('next nonce again, with double the fees', {
    nonce,
    maxFeePerGas: fees.maxFeePerGas * 2n,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas * 2n,
  })
} else if (step === 'fix-one-at-a-time') {
  queue(25)
  const before = await balances()
  for (const payout of rows) {
    const hash = await wallet.writeContract({ address: USDC, abi: erc20Abi, functionName: 'transfer', args: [payout.recipient, payout.amount] })
    await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 250 })
  }
  report('25 payouts, each sent after the one before is mined')
  console.log(`  ${await paid(before)}`)
} else if (step === 'fix-batch') {
  queue(25)
  const before = await balances()
  const abi = parseAbi(['struct Call { address to; uint256 value; bytes data; }', 'function execute(Call[] calls) payable'])
  const calls = rows.map((payout) => ({
    to: USDC as Address,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [payout.recipient, payout.amount] }),
  }))
  const hash = await wallet.writeContract({ address: account.address, abi, functionName: 'execute', args: [calls] })
  await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 250 })
  report('25 payouts in one execute() call through the delegation')
  console.log(`  ${await paid(before)}`)
} else {
  throw new Error(`unknown step ${step}`)
}
process.exit(0)
