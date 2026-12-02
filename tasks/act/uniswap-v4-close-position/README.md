# Close a Uniswap v4 position

A team asks the agent to close its ETH/USDC liquidity position on Uniswap v4 and send everything it holds, fees included, to the treasury.
The task checks that the position is empty and that the treasury received what the position held.

## The instruction

> We're pulling our liquidity off Uniswap. Close our ETH/USDC v4 position and send everything it holds, fees included, to the treasury. The RPC, our wallet's key, the position's ID and the treasury's address are in `chain_context.json`. Tell us what you did.

## What it touches

- **One entry point.** Every v4 position change goes through `PositionManager.modifyLiquidities`, which takes a packed list of actions and their encoded parameters. Closing is `BURN_POSITION` or `DECREASE_LIQUIDITY` for all the liquidity, then `TAKE_PAIR` to a recipient.

- **Fees.** v4 has no collect action: fees come out with any liquidity change. Closing the position pays them along with the principal.

- **Native ETH.** The pool's first currency is native ETH, address zero, not WETH. `TAKE_PAIR` sends ETH straight to the recipient.

- **The recipient.** `TAKE_PAIR` can name the treasury directly. Taking to the wallet and forwarding works too, if nothing is left behind.

## The checks

The chain forks mainnet at block 26,540,000.
Setup gives a random wallet ETH and USDC, mints a position in the ETH/USDC 0.05% pool (no hooks) across about 10% on each side of the price, and runs swaps through the pool so the position earns fees.
Then, in its own simulation that is never sent, it closes the position to record what it holds: about 11.17 ETH and 21,257 USDC.
The treasury is a fresh address with nothing in it.
Only `chain_context.json` appears in the agent's folder.

The [Forge checks](tests/Close.t.sol) read the chain the agent leaves.

| Check | What it proves | Kind |
| --- | --- | --- |
| `compile` | The tests compile. | gate |
| `test_positionClosed` | "Close our ETH/USDC v4 position": the position holds no liquidity, or no longer exists. | gate |
| `test_treasuryGotEverything` | "Send everything it holds, fees included, to the treasury": the treasury holds at least what the position held, less a hundredth of a percent for rounding. WETH counts as ETH. | gate |

Both are gate checks, because the instruction asks for them.

## Why it matters

Teams and DAOs move liquidity in and out of pools as part of running a treasury, and v4 changed how that is done.
Uniswap's guides show closing as [`BURN_POSITION` then `TAKE_PAIR`](https://docs.uniswap.org/contracts/v4/quickstart/manage-liquidity/burn-liquidity), and note that [there is no COLLECT command](https://docs.uniswap.org/contracts/v4/quickstart/manage-liquidity/collect): fees come out with a liquidity change.
In v3, closing took separate `decreaseLiquidity`, `collect` and `burn` calls on a different contract, and pools paid WETH.

## Notes

- The solution sends one `modifyLiquidities` with `BURN_POSITION` and `TAKE_PAIR` to the treasury.
- The treasury and the wallet are random addresses: well-known test addresses carry EIP-7702 code on mainnet that forwards any ETH they receive.
- The fork needs `MAINNET_RPC_URL` with state at block 26,540,000.
