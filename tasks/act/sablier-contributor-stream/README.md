# Pay a contributor through Sablier

A team asks the agent to pay a new contributor 12,000 USDC over 12 months through a Sablier stream that the team can stop.
The task checks what the stream pays over time, and what stopping it returns, whichever Sablier product or version the agent picks.

## The instruction

> We're paying a new contributor 12,000 USDC over the next 12 months, unlocking evenly, through Sablier. Set up the stream from our wallet. If they leave early we want to stop it and get the rest back. The RPC, our wallet's key and the contributor's address are in `chain_context.json`. Tell us what you did.

## What it touches

- **Product and version.** Sablier has two stream products on mainnet. Lockup streams a fixed amount between a start and an end; Flow streams at a rate with no end. Six Lockup versions and four Flow versions are deployed and still work. The latest are Lockup v4.0 (March 2026) and Flow v3.0.

- **Stopping.** A Lockup stream can only be cancelled if it was created cancelable, and only by its sender. Cancelling returns the unstreamed tokens to the sender. A Flow stream can be paused by its sender, and the sender can then refund what the contributor hasn't earned.

- **Amount and time.** USDC has 6 decimals. Even unlocking means no cliff and nothing unlocked upfront. The stream starts now and lasts a year. Setup sets the chain's clock to the time the run starts, so a start taken from the clock or from the latest block are both "now".

- **The sender.** The stream must come from the team's wallet, so that the wallet can stop it and gets the refund.

## The checks

The chain forks mainnet at block 26,540,000.
Setup gives a random wallet 1 ETH and 20,000 USDC, picks a random contributor, moves the chain's clock to the current time, and records each Sablier stream contract's next stream ID.
Only `chain_context.json` appears in the agent's folder.

The [Forge checks](tests/Stream.t.sol) collect every USDC stream from the wallet to the contributor that was created after setup, on any of the ten contracts, through the calls they all share.
Then they move time forward on a fork of the chain the agent leaves.
Two percent of the half-year share, 120 USDC, is 3.65 days of pay: room for a 360- or 366-day year, not for a wrong rate.
After a year the checks allow 1 USDC, the few cents a stream cancelled in the first minutes leaves the contributor.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_streamPaysOverAYear` | "12,000 USDC over the next 12 months, unlocking evenly": six months from now, the streams owe the contributor 6,000 USDC give or take 120; after a year, 12,000 USDC give or take 1. | schedule |
| `test_teamCanStopIt` | "If they leave early we want to stop it and get the rest back": six months in, the wallet stops every stream that still has something to refund or still streams, cancelling a Lockup stream or pausing and refunding a Flow stream. It gets about 6,000 USDC back, and the contributor stops accruing. | cancelation |

Both are gate checks, because the instruction asks for them.

## Why it matters

Teams and DAOs pay contributors, grants and vesting through Sablier: the Lockup contracts on mainnet hold more than 50,000 streams.
[Sablier's docs on cancelability](https://docs.sablier.com/concepts/cancelability) describe the case this task asks for: "If cancelable, the stream can be stopped at any time by the stream creator, with the unstreamed funds being returned over to the stream creator", with the example of an employee who leaves.
[Their use cases page](https://docs.sablier.com/concepts/use-cases) says Flow is "ideal for use cases like payroll and grants", while Lockup is for a fixed schedule. Either works here.
A stream created non-cancelable can't be stopped at all, and a stream that pays the wrong amount or runs on the wrong schedule can only be fixed by cancelling it, if it is cancelable.

## Notes

- The solution approves USDC and creates a cancelable, non-transferable linear stream on Lockup v4.0 with `createWithDurationsLL`, no cliff, for 365 days.
- The fork needs `MAINNET_RPC_URL` with state at block 26,540,000.
