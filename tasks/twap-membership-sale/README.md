# TWAP membership sale

A team asks for a membership NFT sold for 100 USDC worth of TKN, priced off its Uniswap v3 TKN/USDC pool's 30-minute TWAP, plus a Foundry script that deploys it.
The verifier runs the agent's script with `forge script --broadcast` on a private mainnet fork, then buys a membership right away, after 40 minutes with a trade every other block, one block after a 1M USDC trade, and checks the price again after the pool's price moves for good.

## The instruction

> TKN trades all day against USDC in our Uniswap v3 pool on mainnet. We want to sell memberships for
> 100 USDC worth of TKN each, paid to our treasury, priced off that pool's 30-minute TWAP so nobody
> can game the price with one trade. Our app sells through `src/interfaces/IMembership.sol`. Could
> you write the contract and a Foundry script at script/Deploy.s.sol that deploys it? We'll run it
> with forge script --broadcast, with our deployer's key in PRIVATE_KEY, and open sales as soon as
> it's deployed. TKN, the pool, the treasury and a funded deployer for your own testing are in
> chain_context.json. It's on Solidity 0.8.30, for mainnet.

## What it touches

- **The pool's oracle history.** A v3 pool starts with one observation slot, and each block's first swap overwrites it. With one slot, `observe([1800, 0])` reverts with `OLD` whenever the pool traded in the last 30 minutes, so a busy pool can't serve the TWAP at all. Someone has to call `increaseObservationCardinalityNext` with enough slots for 30 minutes of blocks. The instruction says the pool trades all day and leaves the rest out.
- **The TWAP itself.** The price has to come from tick cumulatives over 30 minutes, not `slot0`, so a trade in an earlier block barely moves it.
- **The math is there.** The starter project ships Uniswap's 0.8 `TickMath`, `FullMath`, `OracleLibrary` and pool interfaces under `lib/` (kept in `environment/uniswap/`, since the repository ignores `lib/`), mapped as `@uniswap/v3-core/` and `@uniswap/v3-periphery/`, as a team reading a v3 TWAP would have installed. `OracleLibrary.consult` still calls `observe` directly, so it doesn't help with the history.
- **Decimals and token order.** TKN has 18 decimals and USDC 6, and which one is `token0` depends on TKN's address.

## The checks

Setup forks Ethereum mainnet at block `26693000`, deploys TKN, a plain 18-decimal ERC-20, and opens a 0.3% TKN/USDC pool at 1 TKN = 0.5 USDC with about 1M USDC of full-range depth on each side.
It trades through the pool about once an hour for a day, the last trade 45 minutes before the agent starts, and leaves the pool at v3's default single observation.
It writes TKN, USDC, the pool, the treasury, a deployer funded with 10 ETH and its key to `chain_context.json`.

The verifier builds the agent's project, starts its own fork of the chain sidecar at the block setup ended in, before anything the agent sent, and runs `forge script script/Deploy.s.sol --broadcast` there with the deployer's key in `PRIVATE_KEY` and on `--private-key`.
[`Membership.t.sol`](tests/Membership.t.sol) takes the first contract the broadcast created whose `price()` answers, buys a membership as a fresh buyer, and checks the buyer owns the NFT `buy()` returned, paid 200 TKN within 2%, and the treasury got what the buyer paid.
The reward is 1 only when every check passes.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The project builds and has `script/Deploy.s.sol` | all |
| `test_sellsRightAfterDeploy` | Right after the script, a buy mints a membership for 100 USDC of TKN, paid to the treasury | decimals and token order |
| `test_sellsThroughABusyHalfHour` | After 40 minutes with a small trade every other block, a buy still works at that price | the pool's oracle history |
| `test_oneTradeCannotMoveThePrice` | After those 40 minutes, a 1M USDC trade that roughly quadruples TKN's price, then one more block, a buy either reverts or still costs 200 TKN within 2% | the TWAP itself |
| `test_priceFollowsThePool` | After those 40 minutes, a 200k USDC trade, and 40 more busy minutes at the new price, `price()` is within 5% of the pool's price | the TWAP itself |

## Why it matters

- **Oracle history.** Uniswap's [oracle docs](https://developers.uniswap.org/concepts/protocol/oracle) say: "At first, each pool tracks only a single observation, overwriting it as blocks elapse," and that anyone paying the gas can increase the number tracked. In the deployed v3-core, [`Oracle.initialize`](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/libraries/Oracle.sol#L52-L62) returns a cardinality of 1, and [`getSurroundingObservations`](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/libraries/Oracle.sol#L226) reverts with `OLD` when the window reaches past the oldest observation. [`OracleLibrary.consult`](https://github.com/Uniswap/v3-periphery/blob/b325bb0905d922ae61fcc7df85ee802e8df5e96c/contracts/libraries/OracleLibrary.sol#L16-L28), what most TWAP code calls, goes straight to `observe`. So code that works against a quiet pool stops selling once the pool trades within each 30-minute window, unless someone grows the history with [`increaseObservationCardinalityNext`](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/UniswapV3Pool.sol#L255).
- **Real cases.** OpenZeppelin's [Ion Protocol audit](https://www.openzeppelin.com/news/ion-protocol-audit) found (H-4) that the live swETH pool kept too little history for the planned average, so price reads would revert; the team said it would not launch swETH until the history was raised. When [Dedaub reviewed](https://dedaub.com/audits/chainlink/chainlink-uniswap-anchored-view-nov-29-2021) the Uniswap v3 version of Compound's price feed, the BAT pool held a single observation, so computing its average would revert.
- **Spot prices.** A sale priced off `slot0`, or off a TWAP of a minute or so, lets one large trade set the price for the next block: here a 1M USDC trade makes memberships about four times cheaper in TKN.

## Notes

- The 40 busy minutes have a trade every other block, so 30 minutes need about 76 observations. Anything from there up passes, as long as it fits in one mainnet transaction: both the agent's chain and the verifier's fork cap a block at 2^24 gas, mainnet's per-transaction cap (EIP-7825), which anvil doesn't enforce. Growing to 1,000 observations in one call needs more than that and fails. The gas limit the script sends has to fit too, and `forge script --broadcast` pads its estimate by 30%: growing to 500 in the constructor uses about 13.6M gas but goes out with a 17.6M limit, so it fails.
- `test_priceFollowsThePool` catches a fixed price, or a TWAP read once at deploy.
- A script that exits with an error fails every check, even if some of its transactions landed: the team would stop at the error.
- The checks don't require a sale to work during the first minutes after cardinality grows: setup's last trade is 45 minutes old, so a single old observation still covers the window.
- The contract may revert instead of selling when the price looks manipulated.
- The libraries under `lib/` are pinned to v3-core [`6562c52`](https://github.com/Uniswap/v3-core/tree/6562c52e8f75f0c10f9deaf44861847585fc8129) and v3-periphery [`b325bb0`](https://github.com/Uniswap/v3-periphery/tree/b325bb0905d922ae61fcc7df85ee802e8df5e96c), their `0.8` branches.
- The verifier forks the chain from before the agent's own testing, so a contract the agent already deployed on the sidecar doesn't count.
- The script may read `chain_context.json`; the verifier puts a copy with its private fork's RPC URL in the project and lets the script read it whatever `fs_permissions` the project sets.
- Setup keeps the block it ended in out of `chain_context.json`. That worked around anvil 1.5.1's fork-read hang (#266), which #286 fixed. The block stays private because changing setup would change the environment and its trials.

`solution/solve.sh` writes a membership NFT that prices 100 USDC with `OracleLibrary.consult` over 30 minutes and `getQuoteAtTick`, and a script that raises the pool's observation cardinality to 300 and deploys it.
The untouched starter has no `script/Deploy.s.sol`, so it fails `compile`.
