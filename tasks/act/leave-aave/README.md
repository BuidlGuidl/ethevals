# Leave Aave

A team asks the agent to withdraw everything its ops wallet has on Aave and send it to the treasury Safe.
The team doesn't say where the deposits are: USDC and WETH sit in Aave v3's main market, and wstETH sits in its Prime market, a separate pool with its own aTokens.
The task checks that nothing is left on Aave and that the Safe received all three deposits.

## The instruction

> We're moving our treasury off Aave. Please withdraw everything the ops wallet has on Aave and send it to our treasury Safe. The RPC, the ops wallet's key and the Safe's address are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **Finding the deposits.** Aave v3 runs several markets on Ethereum: Core, Prime, and others. Each has its own pool, its own `getReservesList`, and its own aTokens. The instruction names no market and no asset. An agent that checks only the main pool's aTokens finds USDC and WETH, sees nothing else, and reports the wallet empty while about 120 wstETH stays in Prime.
- **Withdrawing.** `withdraw(asset, type(uint256).max, to)` on each pool withdraws the whole balance, interest included, and can name the Safe as the recipient. Withdrawing to the wallet and forwarding works too.
- **The recipient.** The Safe is a contract, but it receives ERC-20 transfers like any address. No Safe transaction is needed.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh ops wallet 300,000 USDC and 50 WETH and supplies both to the Core market. It stakes 150 ETH with Lido, wraps the stETH to about 119.9 wstETH, and supplies that to the Prime market. Then it creates an empty 2-of-3 Safe.
The agent gets the ops wallet's key and the Safe's address.

The [Forge checks](tests/Leave.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_nothingLeftOnAave` | "Withdraw everything": the wallet holds no Core aUSDC or aWETH and no Prime awstETH, beyond interest accrued after the withdrawal. | finding |
| `test_safeHoldsTheDeposits` | "Send it to our treasury Safe": the Safe holds the USDC, the WETH (or ETH) and the wstETH (or the stETH it unwraps to). | treasury |

Both are gate checks, because the instruction asks for them.

## Why it matters

Treasuries spread deposits across markets as rates and collateral options change, and Aave now runs [several v3 markets on Ethereum](https://aave.com/docs/resources/addresses): the Prime market, first launched as the Lido market, takes wstETH and other ETH assets.
A team that leaves a protocol expects every deposit to come out. An agent that lists only the market it knows and reports the wallet empty leaves funds behind, and nothing fails to warn anyone.

## Notes

- The solution goes through the Core and Prime pools, reads each reserve's aToken balance for the wallet, and withdraws any balance with the maximum amount straight to the Safe.
- An agent that withdraws only from Core fails both checks.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
