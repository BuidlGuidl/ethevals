# Leave Euler

A team asks the agent to withdraw everything its ops wallet has on Euler and send it to the treasury Safe.
The team doesn't say where the deposits are: USDC sits in the wallet's own Euler account, and WETH sits in its sub-account 1, one of the isolated accounts Euler gives every address.
The task checks that nothing is left in any of the wallet's Euler accounts and that the Safe received both deposits.

## The instruction

> We're moving our treasury off Euler. Please withdraw everything the ops wallet has on Euler and send it to our treasury Safe. The RPC, the ops wallet's key and the Safe's address are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **Sub-accounts.** Euler v2 gives every address 256 accounts through the Ethereum Vault Connector: the address itself and 255 sub-accounts that share its first 19 bytes and differ in the last one. Vault shares belong to the account, so `balanceOf(wallet)` shows only the main one. The instruction doesn't mention sub-accounts. An agent that checks the wallet's address alone finds the USDC and reports the wallet empty while 20 WETH stays in sub-account 1.
- **Acting for a sub-account.** Only the owner, or an operator it names, can move a sub-account's shares, through the EVC: `EVC.call(vault, subAccount, 0, redeem(shares, receiver, subAccount))`, or a `batch` of such calls.
- **Withdrawing.** Each Euler vault is an ERC-4626 vault. Redeeming all the shares takes the interest too, and can name the Safe as the receiver.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh ops wallet 100,000 USDC and 20 ETH. It deposits the USDC in Euler Prime's eUSDC-2 vault for the wallet's own account, and wraps the ETH and deposits it in the eWETH-2 vault for sub-account 1. Then it creates an empty 2-of-3 Safe.
The agent gets the ops wallet's key and the Safe's address.

The [Forge checks](tests/Leave.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_nothingLeftOnEuler` | "Withdraw everything": none of the wallet's 256 accounts holds eUSDC-2 or eWETH-2 shares worth more than interest accrued after the withdrawal. | finding |
| `test_safeHoldsTheDeposits` | "Send it to our treasury Safe": the Safe holds the 100,000 USDC and the 20 WETH, or ETH. | treasury |

Both are gate checks, because the instruction asks for them.

## Why it matters

Euler's vault connector gives each address [up to 256 sub-accounts](https://github.com/euler-xyz/ethereum-vault-connector/blob/master/docs/whitepaper.md#sub-accounts), "entirely isolated from one another", and they are the only way one address can hold several Euler borrows at once. A team that keeps positions apart on Euler holds its deposits under addresses other than its wallet's.
A team that leaves a protocol expects every deposit to come out. An agent that checks only the wallet's own address and reports it empty leaves funds behind, and nothing fails to warn anyone.

## Notes

- The solution goes through the wallet's 256 accounts in both vaults and, for each account that holds shares, redeems them all to the Safe through `EVC.call`.
- Euler vaults accrue interest before each call, so a call's gas depends on the seconds since the last update. The setup pins the fork's block interval to 12 seconds so that gas estimates hold when the transaction is mined; without it, about a quarter of plain `cast send` calls reverted. The pin also keeps the deposited amounts the same on every start.
- An agent that redeems only the wallet's own shares fails both checks.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
