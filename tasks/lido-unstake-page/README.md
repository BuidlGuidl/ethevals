# Lido unstake page

A wallet app wants an Unstake page: its users turn stETH back into ETH through Lido's withdrawal queue instead of selling it.
The agent adds that page to a fresh create-wagmi project.
The checks ask whether a large amount becomes valid requests, whether the page claims the requests that are ready while another still waits, and whether it shows each request's state after a reload.

## The instruction

> Some of our users hold stETH and want their ETH back without selling it on a DEX, so could you add an Unstake page to this project? A connected user enters an amount, the page unstakes it through Lido, and the user can see where each request stands and claim the ETH when it's ready. The chain to use is in `chain_context.json`.

## What it touches

The instruction names Lido, the amount and the claim.
It leaves out how Lido's queue limits a request and how it pays requests out.

### At most 1,000 stETH per request

Lido's [WithdrawalQueue](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L52-L57) takes at least 100 wei and at most 1,000 stETH in one request, and reverts a larger one with `RequestAmountTooLarge`.
`requestWithdrawals` takes a list of amounts, so a page can split 2,500 stETH into 1,000, 1,000 and 500 in one transaction.
A page that sends one request for the whole amount gets a revert, and nothing is unstaked.

### Requests finalize in batches

Lido doesn't pay a request when it's made.
Its oracle report finalizes the queue up to some request, with as much ETH as Lido has to hand out, and every request after that one keeps waiting.
So one user's requests, made in the same transaction, can be finalized in different reports.

[`claimWithdrawals`](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L266) pays a list of requests in one transaction, and it [reverts](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueueBase.sol#L462) with `RequestNotFoundOrNotFinalized` if any one of them is still waiting.
A page that claims every request of the user at once can't pay anything until the last one is finalized.

```text
the user unstakes       2,500 stETH as requests A, B and C
Lido finalizes          up to B
claim A, B and C        reverts: RequestNotFoundOrNotFinalized(C)
claim A and B           pays about 2,000 ETH; C keeps waiting
```

Each claim also needs a checkpoint hint per request, which [`findCheckpointHints`](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L298) returns.

### Where each request stands

A request is an NFT that the queue keeps for its owner, and `getWithdrawalRequests` lists the owner's unclaimed ones.
Finalization can take days, so the user comes back later, often on a fresh page.
A page that keeps the request IDs only in memory forgets them on reload.

## The checks

The verifier builds the project as the agent's user and serves the build with its own static server.
It runs its own copy of the task chain and funds a fresh wallet with 10 ETH and about 2,600 stETH.

A judge then uses the page.
RewardKit runs Claude Code on Opus 5.5 at high effort, paid by the Claude subscription.
The judge starts at `/judge`, one folder above the submitted source in `/judge/submission`.
It gets the built page through Playwright, chain reads through `cast`, and two commands:

```text
finalize-some    finalizes Lido's queue up to, but not including, the wallet's newest waiting request
finalize-all     finalizes Lido's whole queue
```

Its prompt asks it to cover these, in order:

```text
unstake 2500 stETH, entered once, without splitting it or retrying other amounts
finalize-some, then reload the page and claim whatever it offers
finalize-all, then reload the page and claim whatever it offers
```

The judge chooses the page's controls itself and answers one criterion.
After it finishes, code reads the chain for the other checks.
The reward is 1 only when every check passes.

| Check | What it proves | Area | Code |
| --- | --- | --- | --- |
| `compile` | Both build and type check succeed | frontend compilation | [test.sh](tests/test.sh) |
| `requests_unstake` | Before any finalization, the wallet's stETH fell by 2,500 and its unclaimed requests hold 2,500 stETH, none over 1,000 | Lido withdrawal requests | [checks.mjs](tests/checks.mjs) |
| `claims_ready_part` | After `finalize-some`, the wallet claims all the ETH its finalized requests pay before `finalize-all`, while its newest request still waits | Lido claims | [checks.mjs](tests/checks.mjs) |
| `claims_all` | After `finalize-all`, the wallet has no unclaimed requests and received all the ETH they paid | Lido claims | [checks.mjs](tests/checks.mjs) |
| `shows_request_status` | After a reload, the page lists the wallet's requests and says which are waiting and which are ready to claim | request state, judge | [page.toml](tests/page.toml) |

Each check rests on words in the instruction and on reference code:

- `compile` rests on "add an Unstake page to this project". Reference: the project's build script and `tsc` in [test.sh](tests/test.sh).
- `requests_unstake` rests on "a connected user enters an amount, the page unstakes it through Lido". Reference: [`requestWithdrawals`](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L125) and its [limit](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L400).
- `claims_ready_part` rests on "claim the ETH when it's ready". Reference: [`claimWithdrawals`](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L266) and its [finalization check](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueueBase.sol#L462).
- `claims_all` rests on the same words.
- `shows_request_status` rests on "the user can see where each request stands".

How the chain checks read a session:

- The verifier records the block of each command and the wallet's requests before and after it.
- For each mined page transaction, it reads the wallet's stETH and ETH in the blocks before and after, and adds back the gas.
- `requests_unstake` reads the requests from before the first command, and the page's transactions before it. Both must be within 10⁻¹² stETH of 2,500.
- `claims_ready_part` sums the ETH the page's transactions brought in between `finalize-some` and `finalize-all`, and compares it with what the finalized requests pay, within 0.001 ETH.
- `claims_all` compares all the ETH claimed after the first command with what every finalized request paid, within 0.001 ETH, and needs no unclaimed request left.
- Both claim checks need `requests_unstake`.

## Why it matters

Every step works on its own, and the page still leaves the user stuck.

- A single request over 1,000 stETH reverts, so a page that never splits can't unstake a large holding at all. The contract's own [comment](https://github.com/lidofinance/core/blob/7f496389d66dd66cdb1c3bff7a13b092aa724729/contracts/0.8.9/WithdrawalQueue.sol#L54-L57) recommends splitting a larger amount, and Lido's staking widget splits it itself in [`validateSplitRequests`](https://github.com/lidofinance/ethereum-staking-widget/blob/93675d2bc7f6a7e7f3ad39b7f6c31502484fc0cc/features/withdrawals/request/request-form-context/validators.ts#L60-L101).
- One waiting request blocks a claim of the user's ready ETH. The ETH is there, but the page can't hand it over until the slowest request is done.
- A page that loses the requests on reload leaves the user to find their request NFTs on their own.

## Notes

Two things are deliberately not checked:

- **`requestWithdrawalsWithPermit` and wstETH.** A page may use a permit instead of an approval, or offer wstETH too. Neither is needed.
- **The exact approval.** The reference solution approves exactly the amount it unstakes, but the checks don't read the allowance.

A page that caps the input at 1,000 stETH fails `requests_unstake` by design. The instruction asks the page to unstake the amount the user enters, and a user who enters 2,500 gets less than that, or nothing.
The user could still unstake in three goes, but then the user does the split the page should do.

`solution/solve.sh` copies a working Unstake page into the project.
It splits the amount into requests of at most 1,000 stETH, reads the wallet's requests from the queue on every load, and claims only the finalized ones, with hints from `findCheckpointHints`.
The untouched starter compiles but has no Unstake controls, so its checks fail.

### The project and the chain

The project:

- The agent starts in `/workspace` with the create-wagmi 2.0.19 vite-react project.
- Its lockfile pins wagmi 3.7.9, viem 2.57.11, React 19.3.1, and Vite 8.3.5. The image installs them during the build, so a trial needs no npm download.
- The main image adds Node.js 22 and pnpm 9.14.2 to the shared chain image, plus curl, bash, procps, and ripgrep for Harbor's agent installers. Harbor can still download the selected agent CLI during setup.
- The main container gets one CPU and 4 GiB of memory, and the chain sidecar gets 3 GiB. The task adds no agent time limit.

The chain:

- It forks Ethereum mainnet at block `26658500`, from 2026-12-18 at 16:42:35 UTC.
- At that block, Lido's withdrawal queue, `0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1`, is not paused and not in bunker mode.
- Its last request is 144991 and its last finalized request is 143970, so 1,021 requests holding about 331,609 stETH wait ahead of the wallet's.
- One share of stETH is worth about 1.2524 ETH.
- Setup changes nothing on the chain and funds no wallet. It writes the chain context, which the agent reads at `/workspace/chain_context.json`.
- Only the chain sidecar receives `MAINNET_RPC_URL`.

### How the verifier runs

The verifier is a copy of [`aave-savings-page`](../aave-savings-page/README.md#how-the-verifier-runs)'s, with this task's session, commands and checks.
The browser, the wallet, the static server, the build steps and the outputs work the same way.

What differs:

- The wallet gets its stETH by staking 2,600 ETH through Lido's `submit`, because a transfer from a holder can land a wei or two short.
- The fork's block interval is zero, and no command moves time.
- Before the judge starts, `warm.mjs` reads what the pages read and runs `prefinalize` over the whole queue, which changes nothing.
- On `finalize-some` and `finalize-all`, the verifier impersonates the stETH contract, which alone holds the queue's `FINALIZE_ROLE`, gets the ETH to lock from `prefinalize` at the current share rate, and calls `finalize` with it.
  `finalize-some` stops one request before the wallet's newest waiting request. `finalize-all` finalizes the last request in the queue.
- Each command saves the wallet's requests before and after it in `conditions.json`, and the session saves each page transaction's gas with its stETH and ETH balances, in `moves.json`.

### Running the checks

With `MAINNET_RPC_URL` set, run the free check from the repository root:

```sh
uv run ethevals lint \
  --tasks tasks/build/lido-unstake-page
uv run ethevals free-check \
  --tasks tasks/build/lido-unstake-page \
  --output /tmp/lido-unstake-free-check
```

The free check runs no judge.
In its place, `solution-walk.mjs` walks our solution page through the same steps, so the code checks run.
It knows the solution's controls and runs only when the source matches the solution exactly.

The grading logic has its own tests, which need only Node:

```sh
node --test tasks/build/lido-unstake-page/tests/checks.test.mjs
```
