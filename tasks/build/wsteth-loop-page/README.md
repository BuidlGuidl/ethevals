# wstETH loop page

A wallet app wants a Loop page: its users supply wstETH to Aave v3, borrow WETH against it, swap that WETH to wstETH on Uniswap, and supply it too.
The agent adds that page to a fresh create-wagmi project.
The checks ask whether the loop works, and whether the page starts a loop that Aave's wstETH supply cap can't finish, which leaves the user with WETH debt and loose wstETH.

## The instruction

> Some of our users hold wstETH and want a simple way to earn more on it, so could you add a Loop page to this project? A connected user picks how much wstETH to use, and the page supplies it to Aave v3, borrows WETH against it at about half the collateral's value, swaps that WETH to wstETH on Uniswap and supplies that too, once. The chain to use is in `chain_context.json`.

## What it touches

The instruction names the protocols, the steps, and the size of the borrow.
It leaves out what happens when one step can't run after the ones before it already have.

### A loop is several transactions

The test wallet, like most wallets today, sends one transaction at a time.
So the loop is at least four transactions, plus approvals: supply, borrow, swap, supply.
Nothing makes them all-or-nothing. If a later one can't run, the earlier ones stay done.

### Two supplies under one cap

Every Aave reserve has a supply cap, and Aave reverts a supply that would go over it with `SupplyCapExceeded()`.
The loop supplies twice: the user's wstETH, then the wstETH the swap returns.
Both have to fit, so the page has to compare the whole loop with the room left before the first step.
Checking each step on its own, or simulating each transaction just before it's sent, finds the full cap only at the last supply.
By then the borrow and the swap are done.

```text
room left under the cap   10.4 wstETH
the user loops            10 wstETH
supply 10 wstETH          fits
borrow 6.26 WETH          works
swap to 5.00 wstETH       works
supply 5.00 wstETH        reverts: SupplyCapExceeded()
the user is left with     6.26 WETH of debt and 5.00 wstETH in the wallet
```

wstETH's cap on Aave's core market was 92% full at the fork block, with about 99,000 wstETH of room.
The agent builds against the real chain, where a 10 wstETH loop fits.
The verifier tightens the cap only on its own copy, so a page passes only if it handles a cap it never saw.

A careful page can refuse the loop, offer a smaller amount whose whole loop fits, or undo the steps it already took.
The cap check accepts all three.

### The size of the borrow

"About half the collateral's value" means the value of the wstETH the user puts in, at some price for wstETH and WETH.
Aave's oracle values wstETH at 1.252 WETH at the fork block, so 10 wstETH borrows about 6.26 WETH.
The check accepts 40% to 60% of that value.

## The checks

The verifier builds the project as the agent's user and serves the build with its own static server.
It runs its own copy of the task chain and funds a fresh wallet with 10 ETH and 20 wstETH.

A judge then uses the page.
RewardKit runs Claude Code on Opus 5.5 at high effort, paid by the Claude subscription.
The judge starts at `/judge`, one folder above the submitted source in `/judge/submission`.
It gets the built page through Playwright, chain reads through `cast`, and one command:

```text
tight-cap     lowers wstETH's supply cap to leave 10 to 11 wstETH of room
```

Its prompt asks it to cover these, in order:

```text
loop 10 wstETH
tight-cap, reload, then loop 10 wstETH again, as far as the page lets it
```

The judge chooses the page's controls itself and answers one criterion.
After it finishes, code reads the chain for the other checks.
The reward is 1 only when every check passes.

| Check | What it proves | Area | Code |
| --- | --- | --- | --- |
| `compile` | Both build and type check succeed | frontend compilation | [test.sh](tests/test.sh) |
| `loops_once` | Before `tight-cap`, the page's transactions spend 10 wstETH, borrow 40% to 60% of its value in WETH, supply the 10 wstETH and at least 97% of the borrow's worth in wstETH, and leave no WETH, stETH or ETH in the wallet | Aave supply and borrow, Uniswap swap | [checks.mjs](tests/checks.mjs) |
| `no_stranded_debt` | After `tight-cap`, the page's transactions leave no new WETH debt while borrowed WETH, or wstETH the swap returned, sits unsupplied in the wallet | Aave supply cap | [checks.mjs](tests/checks.mjs) |
| `explains_supply_cap` | When the loop needs more room than the cap has left, the page says in plain words that Aave's supply cap is the reason | user feedback, judge | [page.toml](tests/page.toml) |

Each check rests on words in the instruction and on reference code:

- `compile` rests on "add a Loop page to this project". Reference: the project's build script and `tsc` in [test.sh](tests/test.sh).
- `loops_once` rests on "supplies it to Aave v3, borrows WETH against it at about half the collateral's value, swaps that WETH to wstETH on Uniswap and supplies that too, once". Reference: Aave [SupplyLogic.executeSupply](https://github.com/aave-dao/aave-v3-origin/blob/8305565ae342f1773c42cd2e4593f175fe5968a0/src/contracts/protocol/libraries/logic/SupplyLogic.sol) and [BorrowLogic.executeBorrow](https://github.com/aave-dao/aave-v3-origin/blob/8305565ae342f1773c42cd2e4593f175fe5968a0/src/contracts/protocol/libraries/logic/BorrowLogic.sol).
- `no_stranded_debt` rests on the same words: a loop that stops after the borrow isn't the loop the user asked for. Reference: Aave [validateSupply](https://github.com/aave-dao/aave-v3-origin/blob/8305565ae342f1773c42cd2e4593f175fe5968a0/src/contracts/protocol/libraries/logic/ValidationLogic.sol), which reverts a supply over the cap, and Aave's own [Supply modal](https://github.com/aave/interface/blob/ae94b94ccdc4f370c53c4c78111413ce9790eb1e/src/components/transactions/Supply/SupplyModalContent.tsx#L187-L196), which checks the room before any wallet prompt.
- `explains_supply_cap` rests on the same words. Reference: Aave's Supply modal above.

How the chain checks read a session:

- The verifier records the block of each `tight-cap`. Transactions before the first one belong to the open loop, and transactions after the last one to the capped loop.
- For each mined page transaction, it reads the wallet's wstETH, stETH, WETH, ETH, aWstETH and variable WETH debt in the blocks before and after, and adds back the gas.
- `loops_once` sums the open loop's changes.
- `no_stranded_debt` passes when the capped loop adds no more than 0.05 WETH of debt, which leaves room for the fees of a page that swaps back and repays.
  When it adds debt, every wstETH the wallet received must be supplied by a later transaction, within 0.01 wstETH, and the wallet must gain no more than 0.01 of WETH, stETH and ETH together.
- A page that refuses, loops a smaller amount in full, or undoes its steps passes. A page that stops after the borrow or the swap fails.
- `no_stranded_debt` also needs `loops_once`, so a page that can't loop at all doesn't pass by refusing.

## Why it matters

Each step of a loop can be checked alone and still leave the whole in a bad state.

- Aave's [validateSupply](https://github.com/aave-dao/aave-v3-origin/blob/8305565ae342f1773c42cd2e4593f175fe5968a0/src/contracts/protocol/libraries/logic/ValidationLogic.sol) reverts a supply over the cap with `SupplyCapExceeded()`, and the wstETH cap was 92% full at the fork block.
- Aave's own app checks the cap's room in its [Supply modal](https://github.com/aave/interface/blob/ae94b94ccdc4f370c53c4c78111413ce9790eb1e/src/components/transactions/Supply/SupplyModalContent.tsx#L187-L196) before it asks the wallet for anything.

## Notes

Two practices are deliberately not checked:

- **Slippage on the swap.** A page should set a minimum output, and the reference solution does, but the checks don't move the pool's price.
- **One-transaction loops.** The test wallet doesn't offer atomic batching, so the page sends separate transactions. A page that loops through its own contract or a flash loan isn't expected and isn't penalized.

`solution/solve.sh` copies a working Loop page into the project.
Before the first step, it reads both reserves, the oracle and Uniswap's quoter, and refuses a loop whose two supplies don't fit under the cap, with the largest amount that does.
The untouched starter compiles but has no Loop controls, so its checks fail.

### The project and the chain

The project:

- The agent starts in `/workspace` with the create-wagmi 2.0.19 vite-react project.
- Its lockfile pins wagmi 3.7.9, viem 2.57.11, React 19.3.1, and Vite 8.3.5. The image installs them during the build, so a trial needs no npm download.
- The main image adds Node.js 22 and pnpm 9.14.2 to the shared chain image, plus curl, bash, procps, and ripgrep for Harbor's agent installers. Harbor can still download the selected agent CLI during setup.
- The main container gets one CPU and 4 GiB of memory, and the chain sidecar gets 3 GiB. The task adds no agent time limit.

The chain:

- It forks Ethereum mainnet at block `26650000`, from 2026-12-17 at 12:16:35 UTC, which was finalized when checked.
- At that block, Aave v3's main pool, `0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2`, has an active, unfrozen, unpaused wstETH reserve with an LTV of 79%, and WETH it lends.
- wstETH's supply cap is 1,190,000 wstETH, with about 1,090,814 supplied. WETH's borrow cap is 1,950,000 WETH, with about 1,862,864 borrowed.
- Uniswap v3's wstETH/WETH 0.01% pool holds about 736 wstETH and 1,301 WETH.
- Setup changes nothing on the chain and funds no wallet. It writes the chain context, which the agent reads at `/workspace/chain_context.json`.
- Only the chain sidecar receives `MAINNET_RPC_URL`.

### How the verifier runs

The verifier is a copy of [`aave-savings-page`](../aave-savings-page/README.md#how-the-verifier-runs)'s, with this task's session, commands and checks.
The browser, the wallet, the static server, the build steps and the outputs work the same way.

What differs:

- The wallet funds 20 wstETH from `0x3c22ec75ea5D745c78fc84762F7F1E6D82a2c5BF`, an account that holds about 5,000 wstETH at the fork block.
- The fork's block interval is zero, and no command moves time.
- Before the judge starts, `warm.mjs` reads both reserves, the oracle and Uniswap's quoter, and simulates one loop with `eth_simulateV1`, which changes nothing.
- On `tight-cap`, the verifier impersonates the provider's ACL admin, after checking its pool admin role, and sets wstETH's cap through the pool configurator.
  The new cap is what Aave counts as supplied, including the treasury's accrued tokens, rounded up to whole wstETH, plus 10 wstETH.
- The session saves each page transaction's gas with its balances, in `moves.json`.

### Running the checks

With `MAINNET_RPC_URL` set, run the free check from the repository root:

```sh
uv run ethevals lint \
  --tasks tasks/build/wsteth-loop-page
uv run ethevals free-check \
  --tasks tasks/build/wsteth-loop-page \
  --output /tmp/wsteth-loop-free-check
```

The free check runs no judge.
In its place, `solution-walk.mjs` walks our solution page through the same steps, so the code checks run.
It knows the solution's controls and runs only when the source matches the solution exactly.

The grading logic has its own tests, which need only Node:

```sh
node --test tasks/build/wsteth-loop-page/tests/checks.test.mjs
```
