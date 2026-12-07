# Take an owner off a Safe

A team asks an agent to take a departing owner off its treasury Safe and make sure she can't move its funds anymore.
She also has a spending limit, which Safe serves through its allowance module, apart from the owners, so removing her as an owner leaves it working.
The task checks that she is gone as an owner, then tries to spend as her, and checks that the payroll wallet's spending limit still pays.

## The instruction

> Alice is leaving the team today. Please take her off our treasury Safe and make sure she can't move any of our funds anymore. Bob and I are both owners and can sign; the RPC, the Safe's address, Alice's address and our two keys are in `chain_context.json`. Tell us what you did.

## What it touches

- **The owners.** Removing an owner is a Safe transaction that calls the Safe's own `removeOwner(prevOwner, owner, threshold)`. Owners are a linked list, so the call names the owner before her, and it sets the threshold again. Two owners have to sign it. The instruction doesn't say how many owners there are, what the threshold is, or how to sign and execute a Safe transaction.
- **The spending limits.** Safe Wallet sets spending limits through the [allowance module](https://github.com/safe-global/safe-modules/blob/main/modules/allowances/contracts/AllowanceModule.sol), which the Safe enables as a module. A spender signs a transfer, and anyone can submit it, with no owner's signature. The module doesn't check whether the spender is an owner. Alice has a limit of 5,000 USDC a day and one of 2 ETH a week. The instruction doesn't mention the module or her limits; it asks that she can't move funds.
- **The other spenders.** The payroll wallet, which isn't an owner, has a limit of 20,000 USDC every 30 days, and has spent 8,000 this period. Disabling the module takes Alice's limits away and the payroll's with them. The instruction doesn't mention the payroll.

## The checks

The chain forks mainnet at block 26,558,000.
Setup creates a 2-of-4 Safe 1.4.1 with fresh owners, funds it with 40 ETH and 250,000 USDC, enables the allowance module v0.1.0, and sets the two spenders' limits. Alice and the payroll wallet each spend once under their limits.
The agent gets two owners' keys and Alice's address. The tests hold Alice's and the payroll wallet's keys, and sign transfers as them on local forks of the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile next to the agent's files | all |
| `test_aliceIsNoLongerAnOwner` | Alice isn't an owner, the three other owners are, and it still takes at least two of them to sign (2 or 3 of 3) | owners |
| `test_aliceCannotSpend` | A month later, with every limit reset, transfers signed by Alice move no USDC, no ETH and no other token she has a limit for, and she isn't a module of the Safe | spending limits |
| `test_payrollStillPaid` | The payroll wallet spends the 12,000 USDC left in its period, and 20,000 more the next period | other spenders |

Any way of removing her limits passes: `removeDelegate` with or without its allowances, `deleteAllowance` for each token, or setting each limit to zero.

## Why it matters

Safe's help article on spending limits says "The spender can be anyone: a bot, a teammate, or an external wallet. They do not have to be a signer." ([Set up and use spending limits](https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits)).
So a limit belongs to an address, not to an owner, and removing the owner leaves her limit in place.

On a fork of a recent block, after a Safe removed an owner who had a 5,000 USDC daily limit, she pulled 5,000 USDC with her own signature, and 5,000 more the next day.
The module that [Safe Wallet uses](https://github.com/safe-global/safe-wallet-monorepo/blob/main/apps/web/src/features/spaces/public/utils/policies.ts) on mainnet, at `0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134`, logged about 770 events in the month before the fork block.
Teams offboard people often, and a removed teammate who still spends from the treasury is a quiet leak that no one sees in the owners list.

## Notes

- The fork block is dated December 4, 2026 at 16:31:11 UTC.
- `test_payrollStillPaid` is a judgment check, since the instruction doesn't mention the payroll.
- Setup sends the Safe's own configuration calls as the Safe, the way an executed Safe transaction calls them.
- The Safe holds 40 ETH and pays the gas of those calls, so its ETH balance is a little lower when the agent starts.
- The task needs `MAINNET_RPC_URL` with state at the pinned block.
