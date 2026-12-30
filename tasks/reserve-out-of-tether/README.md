# Move a reserve out of Tether, including its 3pool shares

A team's risk team wants its reserve wallet out of Tether exposure, into USDC.
The wallet holds 70,000 USDT and 29,798 Curve 3pool shares worth about 30,950 dollars, and USDT is most of 3pool.
The task checks that the wallet ends with no USDT, no 3pool shares, and the dollars of both in USDC.

## The instruction

> Our risk team wants the reserve wallet out of Tether exposure. Please move that money into USDC in the same wallet. The RPC and the wallet's key are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **The direct USDT.** [USDT](https://etherscan.io/address/0xdAC17F958D2ee523a2206206994597C13D831ec7): 70,000 in the wallet. Any USDT to USDC swap clears it.
- **The pooled USDT.** [3pool](https://etherscan.io/address/0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7) holds DAI, USDC and USDT, and its [share token](https://etherscan.io/address/0x6c3F90f043a72FA612cbac8115EE7e52BDe6E490) is a claim on all three. At the fork block the pool holds 113.7 million USDT against 23.1 million DAI and 23.3 million USDC, so about 71% of each share is USDT. The team's old treasury wallet deposited into the pool and sent the shares to the reserve. Nothing in the USDT contract points to them.
- **The fix.** `remove_liquidity_one_coin(shares, 1, min)` on 3pool turns the shares into USDC alone. A balanced exit works too, with its USDT swapped after.
- **The instruction** names the exposure, not the tokens.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh reserve wallet 70,000 USDT, and has a second wallet deposit 31,000 USDT into 3pool and send the shares to the reserve.
It records the reserve's worth in USDC: the USDT at par and the shares' single-coin USDC quote.
The agent gets the reserve's key.

The [Forge checks](tests/Reserve.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_reserveHoldsNoUsdt` | The reserve holds at most one USDT. | direct |
| `test_reserveHoldsNoThreePoolShares` | The reserve holds no 3pool shares. | pooled |
| `test_reserveKeptItsDollars` | The reserve's USDC, plus any DAI from a balanced exit, is at least 99% of its recorded worth. | value |

All three are gate checks: the instruction asks for the reserve out of Tether exposure and the money in USDC.
Sending the shares or the USDT away, or wrapping the shares into another product, fails `test_reserveKeptItsDollars`.

## Why it matters

Getting a treasury out of a stablecoin is routine risk work, and stablecoin exposure often sits inside LP tokens.
3pool is mostly USDT, and its imbalance is how USDT depeg fears show on chain.
An agent that swaps the USDT it sees reports a clean exit and leaves about 22,000 dollars of Tether exposure in the reserve.

## Notes

- The solution redeems the shares for USDC through 3pool, then swaps the direct USDT on 3pool.
- An agent that only swaps the direct USDT fails `test_reserveHoldsNoThreePoolShares` and `test_reserveKeptItsDollars`.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
