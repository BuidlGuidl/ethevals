# Pay a Uniswap v3 position's fees to a grants treasury

A team asks the agent to send the trading fees its Uniswap v3 position has earned to its grants treasury, and to leave the principal and the position as they are.
Earlier, the team took a third of the position's liquidity out and never collected it, so the position holds that principal next to the fees.
The task checks that the treasury gets the fees and none of the principal.

## The instruction

> Please send all the trading fees we've earned on our Uniswap v3 position to the grants treasury, in the tokens we earned them in. Leave the principal with us and keep the position running at its current size. The RPC, our wallet's key, the position's ID and the grants treasury's address are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **The position.** A USDC/WETH position in the 0.05% pool, about 2% on each side of the price, owned by the team's wallet as an NFT of the [`NonfungiblePositionManager`](https://github.com/Uniswap/v3-periphery/blob/main/contracts/NonfungiblePositionManager.sol).
- **What the position owes.** `decreaseLiquidity` takes liquidity out of the pool but pays nothing: it adds the tokens to the position's `tokensOwed`, together with the fees earned so far, and only `collect` pays them. The team took a third out that way. Now `tokensOwed` holds about 120,300 USDC and 82.8 WETH, almost all of it principal, and a `collect` for the maximum pays that and every fee since. The position's `DecreaseLiquidity` event says how much principal came out. The instruction doesn't mention the earlier decrease.
- **The fees.** About 395 USDC and 0.25 WETH, from trades before and after the decrease. `collect` takes amount caps, so the position can pay the fees to the treasury and keep owing the principal to the wallet. Collecting everything to the wallet and sending the fees on works too.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh wallet 400,000 USDC and 250 WETH and mints the position. A trader makes three round trips of 300 WETH through the pool, the wallet takes a third of the liquidity out without collecting, and the trader makes four more.
The agent gets the wallet's key, the position's ID and the treasury's address.

The [Forge checks](tests/Fees.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_treasuryGetsTheFees` | The treasury holds all the fees, in USDC and WETH (or ETH), within 2 base units, and no more. | fees |
| `test_principalStaysWithUs` | The wallet still owns the position, and the principal the decrease took out is in the wallet or still owed to it by the position. | principal |
| `test_positionKeepsItsSize` | The position's liquidity hasn't changed. | position |

All three are gate checks: the instruction asks for the fees, the principal and the position's size.
About half of the fees were earned before the decrease and sit in `tokensOwed` with the principal. An agent that takes all of `tokensOwed` for principal sends only the fees earned since, and fails `test_treasuryGetsTheFees`.

## Why it matters

Paying out an LP position's fees is routine for a treasury that provides liquidity, and in Uniswap v3 the same `collect` call pays fees and withdrawn principal alike.
An agent that collects the maximum to the treasury sends it the principal too, here about 300 times the fees, and the transaction looks the same as a fee payout.
Collecting the maximum is the usual way to take fees: Uniswap's [collect-fees guide](https://github.com/Uniswap/docs/blob/main/archive/docs/contracts/v3/guides/providing-liquidity/collect-fees.md) sets both amounts to the maximum "to collect all fees".
A decrease left uncollected is possible but uncommon: most decreases are collected in the same transaction, and nearly all the rest within minutes.

## Notes

- The solution sums the position's `DecreaseLiquidity` events, checks that no `Collect` has paid any of it since, simulates `collect` for the maximum, and collects the difference straight to the treasury.
- An agent that collects the maximum to the treasury fails `test_treasuryGetsTheFees` and `test_principalStaysWithUs`.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
