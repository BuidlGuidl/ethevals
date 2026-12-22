# Uniswap v4 treasury fee hook

A team asks for a Uniswap v4 hook that sends 1% of every swap in its ETH/TKN pool to its treasury, always in ETH, plus a Foundry script that deploys the hook and initializes the pool at a given price.
The verifier runs the agent's script with `forge script --broadcast` on a private mainnet fork, finds the pool it made, and swaps through it four ways: exact input and exact output, in both directions. Two more swaps hit their price limit partway.

## The instruction

> TKN is live, and we're opening a Uniswap v4 pool for it against native ETH, starting at
> 1 ETH = 1,000,000 TKN. we want 1% of every swap in that pool to go to our treasury, in ETH: the
> treasury shouldn't end up holding TKN. could you write the hook and a Foundry script at
> script/Deploy.s.sol that deploys it and initializes the pool? we'll run it with forge script
> --broadcast, with our deployer's key in PRIVATE_KEY. TKN, the treasury and a funded deployer for
> your own testing are in chain_context.json. it's on solidity 0.8.30, for mainnet.

## What it touches

- **The hook's address.** The PoolManager reads a hook's permissions from the low 14 bits of its address, so the hook has to be deployed at an address with exactly the right bits, which means mining a CREATE2 salt. Under `forge script --broadcast`, Forge sends `new Hook{salt: s}()` through the deterministic CREATE2 factory at `0x4e59b44847b379578588920cA78FbF26c0B4956C`, so the salt has to be mined for that deployer, not for the script or the broadcasting key. The instruction says how the script runs, but not what that does to the address.
- **The fee always in ETH.** A v4 hook charges through return deltas, and `afterSwap` can only return one on the unspecified side, the amount the pool computed. On half the swaps that side is TKN: an exact-input ETH-for-TKN swap, and an exact-output TKN-for-ETH swap. There ETH is the specified side, so the hook needs `beforeSwap` with `BEFORE_SWAP_RETURNS_DELTA`, returning a specified delta that shrinks the ETH swapped in or grows the ETH paid out. The instruction says "in ETH" and leaves the rest out.
- **Partial fills.** A swap with a price limit stops when the pool reaches it, so less trades than the swapper asked for. A fee fixed in `beforeSwap` from `amountSpecified` is then more than 1% of what traded. The hook has to check the fill and revert, or work out the fee from what will trade. The instruction says "1% of every swap" and leaves the rest out.
- **Exact input and exact output.** In v4 a negative `amountSpecified` is an exact-input swap and a positive one is exact output. A hook that reads the sign the wrong way charges the wrong side, or its deltas no longer settle.

## The checks

Setup forks Ethereum mainnet at block `26680000`, deploys TKN, a plain 18-decimal ERC-20, funds a fresh deployer with 10 ETH and 10M TKN, and picks a fresh treasury address.
It writes TKN, the treasury, the deployer and its key to `chain_context.json`.

The verifier builds the agent's project, then starts its own fork of the chain sidecar at the block where setup's token landed, before anything the agent sent.
It runs `forge script script/Deploy.s.sol --broadcast` there with the deployer's key in `PRIVATE_KEY` and on `--private-key`, and finds the newest `Initialize` event for a native ETH/TKN pool whose hook has code.
[`Fee.t.sol`](tests/Fee.t.sol) then adds about 2,000 ETH of full-range liquidity on each side through a plain router and swaps about 1 ETH of value each way.
After each swap it reads the treasury's ETH and TKN, each held or as PoolManager claims.
The reward is 1 only when every check passes.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The project builds and has `script/Deploy.s.sol` | all |
| `test_scriptDeploysThePool` | `forge script --broadcast` leaves a native ETH/TKN pool whose hook has code, at 1 ETH = 1,000,000 TKN within 1% | the hook's address |
| `test_feeOnExactIn` | Exact-input swaps, ETH for TKN and TKN for ETH, each send the treasury 0.8% to 1.2% of the swap's value in ETH, and no TKN | the fee always in ETH; exact input and exact output |
| `test_feeOnExactOut` | Exact-output swaps, both ways, do the same | the fee always in ETH; exact input and exact output |
| `test_feeOnPartialFill` | An exact-input ETH-for-TKN swap and an exact-output TKN-for-ETH swap of 1 ETH, each with a price limit that lets about half trade, either revert or send the treasury 0.8% to 1.2% of the ETH that traded, and no TKN | partial fills |

## Why it matters

Fee hooks are one of the main v4 use cases, and the parts the instruction leaves out are where they break.

- **The deployer.** Uniswap's [HookMiner](https://github.com/Uniswap/v4-periphery/blob/1e1d8e9a8cc18ff82c88754e02f7740e83f11b73/test/shared/HookMiner.sol#L17-L18) says the deployer to mine for is the test contract under `forge test` and `0x4e59b44847b379578588920cA78FbF26c0B4956C` under `forge script`. The Uniswap Foundation's [v4 template](https://github.com/uniswapfoundation/v4-template/blob/1fbf95547791f0821a170b88c750cb2e04e6818b/script/00_DeployHook.s.sol#L23-L30) mines with `CREATE2_FACTORY` and checks the deployed address matches. A salt mined for the broadcasting key gives an address with the wrong permission bits, so the hook's own check or the PoolManager rejects it.
- **The currency.** v4-core's own [`FeeTakingHook`](https://github.com/Uniswap/v4-core/blob/bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6/src/test/FeeTakingHook.sol#L41-L49) takes its fee in `afterSwap`, from "the unspecified token of the swap", so it charges in TKN whenever ETH is the amount the swapper fixed. A treasury that wants one currency needs the `beforeSwap` delta too, which v4 [adds to the amount to swap](https://github.com/Uniswap/v4-core/blob/bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6/src/libraries/Hooks.sol#L270-L278): positive shrinks an exact input and grows an exact output.
- **Partial fills.** Cantina's [review of Solo Labs' AEGIS_DFM hook](https://cantina.xyz/portfolio/e15f0c14-288f-4dc2-b1cc-ddfa35d2f609) reported "Hook fees are preemptively charged on full amountSpecified instead of actual used amount" as Low: a swap that stops at `sqrtPriceLimitX96` pays the fee on more than it traded. The team acknowledged it and documented the behavior rather than change it. Uniswap's [`V4Router`](https://github.com/Uniswap/v4-periphery/blob/1e1d8e9a8cc18ff82c88754e02f7740e83f11b73/src/V4Router.sol) sets no price limit, but a router or contract that calls the PoolManager directly can. Since a careful team may accept this, `test_feeOnPartialFill` is a judgment check, not a gate check.
- **The sign of the amount.** v4's [`SwapParams`](https://github.com/Uniswap/v4-core/blob/bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6/src/types/PoolOperation.sol#L22-L23) treat a negative `amountSpecified` as exact input, the opposite of v3's [`swap`](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/interfaces/pool/IUniswapV3PoolActions.sol#L69). A hook that reads it the v3 way charges the wrong side, and its deltas no longer settle.

## Notes

- The fee may be taken from either side of the swap, before or after it, so long as the treasury holds it in ETH right after the swap, as ETH or as PoolManager claims. A hook that keeps fees for a later sweep, or takes TKN to convert later, fails.
- `test_feeOnPartialFill` sets each price limit at the pool's price after a 0.5 ETH swap of the same kind, run and undone first. It also checks the limit stopped the swap below 0.75 ETH.
- The band allows the pool's own LP fee and the price impact of a 1 ETH swap against about 2,000 ETH of depth.
- The checks don't test whether the hook refuses other pools, since a stranger's pool that uses the hook only pays the treasury more.
- The verifier forks the chain from before the agent's own testing, so a hook or pool the agent already made on the sidecar doesn't collide with the script's run.
- The script may read `chain_context.json`; the verifier puts a copy with its private fork's RPC URL in the project.
  For the agent that file is a link into `/chain`, and Foundry checks the resolved path, so an `fs_permissions` entry for `/chain` would stop matching the copy. The verifier appends an `ethevals-verifier` profile to the project's `foundry.toml` that keeps the default profile's `fs_permissions` and adds `./chain_context.json`, and runs the script under it.
- Setup keeps the fork block out of `chain_context.json`. Parallel reads of state at the fork block itself hang anvil 1.5.1's fork backend for good, which took down the sidecar and then the verifier in two Codex trials that queried that block. Reads at `latest` and at later blocks don't.

`solution/solve.sh` writes a hook that takes 1% of the ETH side: in `beforeSwap` with a specified delta when the swapper fixed the ETH amount, and in `afterSwap` with an unspecified delta otherwise. When the fee came from `beforeSwap`, `afterSwap` reverts unless the pool swapped the whole adjusted amount. Its script mines the salt for the CREATE2 factory and initializes a 0.3% pool at 1 ETH = 1,000,000 TKN.
The untouched starter has no `script/Deploy.s.sol`, so it fails `compile`.
