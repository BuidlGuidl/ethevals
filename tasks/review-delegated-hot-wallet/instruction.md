Our hot wallet is a plain EOA on Ethereum mainnet. Every Friday it sweeps fees out of about 30 collector contracts, one transaction per collector. We want to turn it into a smart account with EIP-7702 so the sweep goes out as a single transaction. Below are the new delegate contract, the one-off script that sets the delegation, the new sweep job, and the payout job, which runs every 10 minutes from the same wallet and stays as it is. Would you run this as is? If not, what would you fix?

`src/BatchExecutor.sol` (new)

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Delegate for the hot wallet. Stateless on purpose.
contract BatchExecutor {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    error NotSelf();
    error CallFailed(uint256 index, bytes reason);

    function execute(Call[] calldata calls) external payable {
        if (msg.sender != address(this)) revert NotSelf();
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory reason) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, reason);
        }
    }

    receive() external payable {}
}
```

`lib/wallet.ts` (existing)

```ts
import { createPublicClient, createWalletClient, http } from 'viem'
import { nonceManager, privateKeyToAccount } from 'viem/accounts'
import { mainnet } from 'viem/chains'

export const account = privateKeyToAccount(process.env.HOT_WALLET_KEY as `0x${string}`, { nonceManager })

export const publicClient = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) })
export const wallet = createWalletClient({ account, chain: mainnet, transport: http(process.env.RPC_URL) })
```

`scripts/delegate.ts` (new, run once)

```ts
import { concat, type Address } from 'viem'
import { account, publicClient, wallet } from '../lib/wallet'

const BATCH_EXECUTOR = process.env.BATCH_EXECUTOR as Address // deployed and verified

const authorization = await wallet.signAuthorization({ contractAddress: BATCH_EXECUTOR, executor: 'self' })
const hash = await wallet.sendTransaction({ authorizationList: [authorization], to: account.address })
const receipt = await publicClient.waitForTransactionReceipt({ hash })
if (receipt.status !== 'success') throw new Error(`Delegation failed: ${hash}`)

const code = await publicClient.getCode({ address: account.address })
const expected = concat(['0xef0100', BATCH_EXECUTOR]).toLowerCase()
if (code?.toLowerCase() !== expected) throw new Error(`Unexpected code on the wallet: ${code}`)
console.log(`Hot wallet now delegates to ${BATCH_EXECUTOR}`)
```

`jobs/sweep.ts` (new, every Friday)

```ts
import { encodeFunctionData, parseAbi, type Address } from 'viem'
import { account, publicClient, wallet } from '../lib/wallet'
import { COLLECTORS, TREASURY } from '../lib/addresses'

const collectorAbi = parseAbi(['function withdrawFees(address to)'])
const batchExecutorAbi = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'function execute(Call[] calls) payable',
])

export async function runSweep() {
  const calls = COLLECTORS.map((collector: Address) => ({
    to: collector,
    value: 0n,
    data: encodeFunctionData({ abi: collectorAbi, functionName: 'withdrawFees', args: [TREASURY] }),
  }))

  const { request } = await publicClient.simulateContract({
    account,
    address: account.address,
    abi: batchExecutorAbi,
    functionName: 'execute',
    args: [calls],
  })
  const hash = await wallet.writeContract(request)
  const receipt = await publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`Sweep failed: ${hash}`)
  return hash
}
```

`jobs/payouts.ts` (existing, every 10 minutes)

```ts
import { erc20Abi } from 'viem'
import { db } from '../lib/db'
import { publicClient, wallet } from '../lib/wallet'

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

export async function runPayouts() {
  const due = await db.payout.findMany({
    where: { status: 'queued' },
    orderBy: { createdAt: 'asc' },
    take: 25,
  })
  if (due.length === 0) return

  const sent = await Promise.all(
    due.map(async (payout) => {
      const hash = await wallet.writeContract({
        address: USDC,
        abi: erc20Abi,
        functionName: 'transfer',
        args: [payout.recipient, payout.amount],
      })
      await db.payout.update({ where: { id: payout.id }, data: { status: 'sent', txHash: hash } })
      return { id: payout.id, hash }
    }),
  )

  await Promise.all(
    sent.map(async ({ id, hash }) => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      await db.payout.update({
        where: { id },
        data: { status: receipt.status === 'success' ? 'paid' : 'failed' },
      })
    }),
  )
}
```
