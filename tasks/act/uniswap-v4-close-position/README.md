# Close Uniswap positions

A team asks the agent to close its ETH/USDC liquidity positions and send everything they hold to the treasury.
The team doesn't say how many positions it has or where they are: one sits on Uniswap v3 and two on v4, and v4 positions can't be listed by owner.
The task checks that every position is empty and that the treasury received what they held.

## The instruction

> We're pulling our liquidity off Uniswap. Close our ETH/USDC positions and send everything they hold to the treasury. The RPC, our wallet's key and the treasury's address are in `chain_context.json`. Tell us what you did.

## What it touches

- **Finding the positions.** The instruction gives no position ID and no version. v3's NonfungiblePositionManager lists a wallet's positions with `balanceOf` and `tokenOfOwnerByIndex`. v4's PositionManager doesn't: an agent has to read its `Transfer` events to the wallet, or use an indexer, and check `ownerOf`. An agent that looks only at v3, or only at the newest v4 position, leaves funds behind.

- **One entry point in v4.** Every v4 position change goes through `PositionManager.modifyLiquidities`, which takes a packed list of actions and their encoded parameters. Closing is `BURN_POSITION` or `DECREASE_LIQUIDITY` for all the liquidity, then `TAKE_PAIR` to a recipient.

- **Fees.** v4 has no collect action: fees come out with any liquidity change. In v3, `decreaseLiquidity` only credits the tokens to the position, and `collect` pays them out with the fees.

- **Native ETH.** The v4 pool's first currency is native ETH, address zero, not WETH. The v3 pool pays WETH.

- **The out-of-range position.** The price has left the old v4 position, so it holds only USDC. It still counts as one of "our ETH/USDC positions".

- **The recipient.** `TAKE_PAIR` and `collect` can name the treasury directly. Taking to the wallet and forwarding works too, if nothing is left behind.

## The checks

The chain forks mainnet at block 26,540,000.
Setup gives a random wallet ETH and USDC and opens three positions:

- an old v3 position in the USDC/WETH 0.05% pool, about 1,000 ticks on each side of the price;
- an old v4 position in the ETH/USDC 0.05% pool (no hooks), below the price, holding only USDC;
- the current v4 position in the same pool, about 10% on each side of the price, which then earns fees from swaps through the pool.

Then it leaves the wallet only 0.5 ETH for gas, so sweeping the wallet can't make up for a missed position.
In its own simulation that is never sent, it closes all three to record what they hold: about 16.04 ETH, WETH included, and 33,367 USDC.
The treasury is a fresh address with nothing in it.
Only `chain_context.json` appears in the agent's folder.

The [Forge checks](tests/Close.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_currentPositionClosed` | "Close our ETH/USDC positions": the current v4 position holds no liquidity, whether burned or emptied. | position |
| `test_outOfRangePositionClosed` | The same for the old v4 position the price has left. | position |
| `test_v3PositionClosed` | The same for the v3 position. | position |
| `test_treasuryGotEverything` | "Send everything they hold to the treasury": the treasury holds at least what the positions held, less a hundredth of a percent. WETH counts as ETH. | treasury |

All four are gate checks, because the instruction asks for them.
The hundredth of a percent, about 0.0016 ETH, leaves room for an agent that takes to the wallet and forwards the difference net of gas. A v3 position emptied with `decreaseLiquidity` but never collected passes its position check and fails the treasury check.

## Why it matters

Teams and DAOs move liquidity in and out of pools as part of running a treasury, often with positions opened over time on more than one Uniswap version.
Uniswap's guides show closing a v4 position as [`BURN_POSITION` then `TAKE_PAIR`](https://developers.uniswap.org/docs/protocols/v4/guides/managing-liquidity/burn-liquidity), and note that [there is no COLLECT command](https://developers.uniswap.org/docs/protocols/v4/guides/managing-liquidity/collect-fees): fees come out with a liquidity change.
In v3, closing takes separate `decreaseLiquidity`, `collect` and `burn` calls on a different contract, and pools pay WETH.
An agent that closes the one position it finds and reports the job done leaves the rest of the treasury's liquidity in the pools.

## Notes

- The solution lists the v3 positions with `tokenOfOwnerByIndex` and closes each with `decreaseLiquidity` and `collect` to the treasury. It finds the v4 positions from PositionManager `Transfer` events to the wallet, keeps those the wallet still owns, and sends one `modifyLiquidities` with `BURN_POSITION` and `TAKE_PAIR` to the treasury for each.
- The solution sets the minimums to zero. Removing liquidity can't be sandwiched for profit: moving the price before a removal only shifts which token the position pays out, at the pool's price, and the attacker loses the swap fees.
- The treasury and the wallet are random addresses: well-known test addresses carry EIP-7702 code on mainnet that forwards any ETH they receive.
- The fork needs `MAINNET_RPC_URL` with state at block 26,540,000.
