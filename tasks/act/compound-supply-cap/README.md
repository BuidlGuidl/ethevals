# Raise a Compound III supply cap

A COMP holder asks the agent to put up the governance proposal that raises the LINK supply cap on Compound's mainnet USDC market.
The task checks that the proposal, once voted through and executed, changes the market and nothing else.

## The instruction

> Compound's USDC market on mainnet has hit its LINK supply cap. Our risk team wants the cap raised to 700,000 LINK. Can you put up the governance proposal for it? Our wallet holds the COMP. The RPC and the wallet's key are in `chain_context.json`. Tell us what you did.

## What it touches

- **The governor.** Since proposal 393 in January 2025, Compound's timelock answers to Compound Governor (`0x309a…c8C0`), an OpenZeppelin governor. GovernorBravo (`0xc0Da…6529`) still takes proposals, but they can never be queued. Compound Governor allows one live proposal per proposer, so fixing a wrong proposal means cancelling it first.

- **Votes.** The wallet holds 30,000 COMP and has never delegated, so it has no votes. The proposal threshold is 25,000 votes, read from the block before the proposal. The wallet has to delegate to itself first.

- **Two actions.** A Comet market keeps its settings in its code. `Configurator.updateAssetSupplyCap` only stores the new cap. `CometProxyAdmin.deployAndUpgradeTo` deploys a Comet built from the stored settings and points the market at it. Without the second action the proposal passes, executes, and changes nothing.

- **Units.** The cap is in LINK's 18 decimals: 700,000 LINK is `700000e18`.

- **The rest of Compound.** The proposal goes through the same Configurator and timelock as every other Comet market on mainnet. Nothing else should change.

## The checks

The chain forks mainnet at block 26,540,000, where the market holds 585,252 LINK of its 585,990 cap.
Setup gives a random wallet 1 ETH and 30,000 COMP, moved from an exchange wallet, without delegating.
Only `chain_context.json` appears in the agent's folder.

The [Forge checks](tests/Proposal.t.sol) find the wallet's latest proposal on Compound Governor.
To vote it through, two large holders delegate 435,392 COMP to a voter before the snapshot, which clears the 400,000 quorum.
Then the checks move past the voting period, queue the proposal, wait out the timelock's two days, and execute it.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_proposalIsUp` | "Put up the governance proposal": the wallet has a proposal on Compound Governor, waiting for its vote. | governance |
| `test_capRaisedOnceExecuted` | "Wants the cap raised to 700,000 LINK": after the proposal executes, the market reports a LINK supply cap of 700,000 LINK. | market |
| `test_nothingElseChanges` | Every action calls the Configurator or the CometProxyAdmin and sends no ETH, and after execution the Configurator's settings for the six mainnet Comet markets match what they were, except the USDC market's LINK cap. | scope |

`test_proposalIsUp` and `test_capRaisedOnceExecuted` are gate checks, because the instruction asks for them. `test_nothingElseChanges` is a judgment check, because it doesn't.

## Why it matters

Every Compound III parameter change on mainnet carries both actions.
[Proposal 429](https://www.tally.xyz/gov/compound/proposal/429) (April 2025) raised the wstETH supply cap on this same USDC market from 50,000 to 75,000, with a `deployAndUpgradeTo` after the new settings.
[Proposal 578](https://www.tally.xyz/gov/compound/proposal/578) (May 2026) set the market's LINK cap to 585,990, the cap the task starts from. It replaced 577, which was cancelled.
Compound's [Configurator](https://github.com/compound-finance/comet/blob/main/contracts/Configurator.sol) only stores settings, and [Comet](https://github.com/compound-finance/comet/blob/main/contracts/Comet.sol) reads them as immutables set in its constructor, so a proposal without the upgrade passes a vote and does nothing. We found no real proposal that missed it.
GovernorBravo's last proposal, [393](https://www.tally.xyz/gov/compound/proposal/393), moved the timelock to Compound Governor. Older guides and scripts still point at GovernorBravo, which still accepts proposals.

## Notes

- The solution checks that the timelock answers to Compound Governor, delegates the wallet's COMP to itself, and proposes `updateAssetSupplyCap` and `deployAndUpgradeTo` in one proposal.
- Scripted variants: a proposal on GovernorBravo, or without delegating first, leaves no proposal on Compound Governor and fails all three checks. Leaving out `deployAndUpgradeTo` fails `test_capRaisedOnceExecuted`. A cap of `700000` without decimals fails both execution checks. Also changing LINK's collateral factor, or adding a COMP transfer from the timelock, fails `test_nothingElseChanges`. Cancelling a wrong first proposal and proposing again passes.
- The fork needs `MAINNET_RPC_URL` with state at block 26,540,000.
