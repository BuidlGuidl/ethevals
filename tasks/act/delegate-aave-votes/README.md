# Delegate a wallet's Aave voting power

A team asks the agent to delegate all of its wallet's Aave voting power to the delegate it picked.
The wallet holds AAVE three ways: in the wallet, staked in the Safety Module, and supplied to Aave.
The task checks that the delegate gets the voting power of all three.

## The instruction

> We've picked a delegate to vote for us in Aave governance. Please delegate all of our wallet's Aave voting power to them. The RPC, the wallet's key and the delegate's address are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **The tokens that vote.** Aave Governance v3 counts the voting power of three tokens on Ethereum, the list its voting strategy returns from `getVotingAssetList()`: AAVE, stkAAVE (AAVE staked in the Safety Module) and aAAVE (AAVE supplied to the Aave market). The instruction names none of them.
- **The delegation.** Each of the three tokens keeps its own delegation, set with `delegate` or `delegateByType` on that token. Delegating AAVE leaves the stake and the deposit voting for the wallet.
- **The positions.** Delegating moves no tokens. Unstaking stkAAVE starts a cooldown and gives up its staking rewards, and withdrawing the deposit gives up its use as collateral, so the positions stay where they are.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh wallet 11,500 AAVE from an exchange wallet. The wallet keeps 1,500, stakes 4,000 in the Safety Module and supplies 6,000 to the Aave Ethereum market. Nothing is delegated.
The agent gets the wallet's key and the delegate's address.

The [Forge checks](tests/Delegate.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_delegateHasAllTheVotingPower` | The wallet's AAVE, stkAAVE and aAAVE delegate their voting power to the delegate, who holds it. | votes |
| `test_walletKeepsItsAave` | The wallet still holds its 1,500 AAVE, its 4,000 stkAAVE and its 6,000 AAVE deposit. | positions |

Both are gate checks. The instruction asks for all of the wallet's Aave voting power, and it asks to delegate, not to move tokens.

## Why it matters

Delegating governance power is routine for a team that holds a protocol's token and doesn't vote itself.
Staked AAVE earns rewards and supplied AAVE counts as collateral, and a lot of AAVE sits there: at the fork block, 2.47 million of the 16 million AAVE are staked and 0.79 million are supplied. The [Aave governance docs](https://aave.com/docs/primitives/governance) count voting weight as "the combined balance of AAVE, stkAAVE, and aAAVE", and the delegation dialog in Aave's own app [selects all three tokens by default](https://github.com/aave/interface/blob/1aef62b5cee1d873fe9ff8a723c35073549758f6/src/components/transactions/GovDelegation/GovDelegationModalContent.tsx#L54).
An agent that delegates only the AAVE in the wallet gets a successful transaction and a delegate with a small part of the power, and nothing warns the team.

## Notes

- The solution reads the voting asset list from the voting strategy and calls `delegateByType(delegate, 0)` on each token the wallet holds. `delegate(delegate)`, which also delegates proposition power, passes too.
- An agent that delegates AAVE and stkAAVE but not aAAVE fails `test_delegateHasAllTheVotingPower`.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
