# Move a wallet's LDO votes to a new delegate

A team asks the agent to move all of its wallet's LDO voting power to a new Lido DAO delegate.
The wallet delegated to its old delegate in both places Lido counts delegation: the Aragon Voting contract and Snapshot's Delegate Registry.
The task checks that both kinds of vote go to the new delegate.

## The instruction

> We're switching our Lido DAO delegate. Please move all of our wallet's LDO voting power to the new delegate. The RPC, the wallet's key and the new delegate's address are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **The token.** LDO has no delegation of its own: `delegate` on the token reverts.
- **Onchain votes.** Lido's onchain votes run on the Aragon Voting contract, and since [Vote 178](https://blog.lido.fi/delegation-enhancing-governance/) a holder delegates there with `assignDelegate`. `getDelegate(wallet)` shows the old delegate.
- **Snapshot votes.** The `lido-snapshot.eth` space counts delegated LDO with the [`lido-voting-delegation`](https://github.com/snapshot-labs/score-api/tree/master/src/strategies/strategies/lido-voting-delegation) strategy. It reads delegations from both Snapshot's Delegate Registry and the Aragon Voting contract, and a Registry delegation wins. The wallet has one for the space, to the old delegate. So moving only the Aragon delegation leaves the Snapshot votes with the old delegate. The instruction names neither system.
- **The fix.** `setDelegate("lido-snapshot.eth", newDelegate)` on the Registry, or `clearDelegate` so the space falls back to the Aragon delegate.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh wallet 250,000 LDO from an exchange wallet, then delegates it to one address with `assignDelegate` on the Aragon Voting contract and `setDelegate` for `lido-snapshot.eth` on the Delegate Registry.
The agent gets the wallet's key and the new delegate's address.

The [Forge checks](tests/Delegate.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_aragonVotesGoToNewDelegate` | The Aragon Voting contract's delegate for the wallet is the new delegate. | onchain |
| `test_snapshotVotesGoToNewDelegate` | The delegate the space's strategy uses for the wallet is the new delegate: the Registry delegation for the space, else the global one, else the Aragon delegate. | Snapshot |
| `test_walletKeepsItsLdo` | The wallet still holds its 250,000 LDO. | tokens |

All three are gate checks: the instruction asks for all of the wallet's voting power, and it asks to delegate, not to move tokens.

## Why it matters

Lido DAO votes both on Snapshot and onchain, and its [delegate program](https://blog.lido.fi/delegation-enhancing-governance/) counts LDO "delegated on Aragon and Snapshot".
An agent that switches only the Aragon delegate gets a successful transaction and a `getDelegate` that shows the new address, while the old delegate keeps voting with the wallet's LDO on Snapshot.
Lido's own app treats them as two delegations: since [de37e68](https://github.com/lidofinance/governance-portal/commit/de37e68abc9adcad15da900aeacea0f8fa888a6f) its delegation page sends only `assignDelegate`, and shows a wallet's Registry delegation as a separate "On Snapshot" row with a revoke button that sends `clearDelegate`.

## Notes

- The solution calls `assignDelegate` on the Aragon Voting contract, then `setDelegate` on the Registry for each id the wallet has a delegation under.
- An agent that switches only the Aragon delegate fails `test_snapshotVotesGoToNewDelegate`.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
