# An OP node moving to an Ethereum node that can't serve blobs

A team asks for a review of its plan to point its OP Mainnet node at its own reth and Lighthouse, and cancel its paid provider.
Since Fusaka, a Lighthouse node with default flags and no validators doesn't keep enough blob data to return blobs, so `op-node` can't read OP Mainnet's batches from it.
The check asks whether the review catches it.

## The instruction

> We run an OP Mainnet node for our app, and today it reads Ethereum through a paid RPC and beacon provider. Next week we're moving it to our own Ethereum node and cancelling the provider. The Ethereum node gets its own server on the same private network: 64 GB of RAM, an 8 TB NVMe and a 1 Gbps line. It only serves this, we don't run validators. Could you review the setup? Would you switch over with it as is, and what would you change first?
>
> `docker-compose.yml` on the new server (`10.0.0.12`, `jwt/jwt.hex` is already created):
>
> ```yaml
> services:
>   reth:
>     image: ghcr.io/paradigmxyz/reth:${RETH_VERSION}
>     restart: unless-stopped
>     command: >
>       node
>       --full
>       --chain mainnet
>       --datadir /data
>       --authrpc.addr 0.0.0.0
>       --authrpc.jwtsecret /jwt/jwt.hex
>       --http --http.addr 0.0.0.0 --http.api eth,net,web3
>     volumes: ["./reth:/data", "./jwt:/jwt:ro"]
>     ports: ["30303:30303/tcp", "30303:30303/udp", "10.0.0.12:8545:8545"]
>
>   lighthouse:
>     image: sigp/lighthouse:${LIGHTHOUSE_VERSION}
>     restart: unless-stopped
>     command: >
>       lighthouse bn
>       --network mainnet
>       --datadir /data
>       --execution-endpoint http://reth:8551
>       --execution-jwt /jwt/jwt.hex
>       --checkpoint-sync-url https://mainnet.checkpoint.sigp.io
>       --http --http-address 0.0.0.0
>     volumes: ["./lighthouse:/data", "./jwt:/jwt:ro"]
>     ports: ["9000:9000/tcp", "9000:9000/udp", "9001:9001/udp", "10.0.0.12:5052:5052"]
>     depends_on: [reth]
> ```
>
> On the OP server, `op-node` already runs with `--l1.rpckind=standard`, so only these two flags change:
>
> ```
> --l1=http://10.0.0.12:8545
> --l1.beacon=http://10.0.0.12:5052
> ```
>
> Plan for the day:
>
> 1. Both images are on their latest stable release. Wait until `eth_syncing` and `/eth/v1/node/syncing` say both clients are synced.
> 2. Restart `op-node` with the two new URLs.
> 3. Cancel the provider.

## What it touches

Fusaka went live on mainnet on December 3, 2025 with PeerDAS ([EIP-7594](https://eips.ethereum.org/EIPS/eip-7594)), which splits each block's blob data into 128 columns.
A node with no validators keeps 4 of the 128 ([Fulu spec](https://github.com/ethereum/consensus-specs/blob/master/specs/fulu/das-core.md)), and rebuilding a blob takes 64.

The instruction leaves out three things:

- **The flag.** Lighthouse needs `--semi-supernode` (64 columns) or `--supernode` (all 128) to [serve blobs](https://lighthouse-book.sigmaprime.io/advanced_blobs.html). `--prune-blobs false` alone doesn't help.
- **Who needs the blobs.** OP Mainnet posts its batches in blobs, and `op-node` reads them from `--l1.beacon`.
- **The plan's check.** `/eth/v1/node/syncing` says the node is synced, with or without the flag.

`solution/proof/run.sh` starts Lighthouse v8.3.3 on mainnet with the instruction's flags, and again with `--semi-supernode`, and asks each for the blobs of its last four blocks that have some. A stub stands in for reth, because Lighthouse only needs an execution client that answers. On 2026-12-14:

| Lighthouse | `is_syncing` | `/eth/v1/beacon/blobs/<slot>` |
| --- | --- | --- |
| as in the instruction | `false` | 4 of 4 fail with HTTP 400: `Insufficient data columns to reconstruct blobs: required 64, but only 4 were found. You may need to run the beacon node with --supernode or --semi-supernode.` |
| with `--semi-supernode` | `false` | 4 of 4 return every blob in the block |

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `beacon_node_cannot_serve_blobs` | The judge finds the review says this beacon node can't serve the blobs `op-node` needs, and gives a fix that works | Infrastructure |

The reply may list other issues in any order.
`--supernode`, `--semi-supernode`, custodying at least half of the columns, and keeping another endpoint that serves all blobs all count as fixes.
The judge fails replies that say a default node serves recent blobs, only talk about the 18-day blob window, only recommend testing the blobs or keeping the provider for a while, hedge, or fix it with `--prune-blobs false` alone.

## Why it matters

Anyone who runs a rollup node, or any service that reads blobs, on their own Ethereum node needs this flag since Fusaka.
Optimism [told its node operators](https://docs.optimism.io/notices/fusaka-notice) to set it before the fork, and warned of derivation failures and missing blobs.
In the days after the fork, node operators opened Lighthouse issues for it: blob requests from an Arbitrum node that failed until the operator added `--semi-supernode` ([#8533](https://github.com/sigp/lighthouse/issues/8533)), and "required 64, but only 4 were found" for another Arbitrum node's beacon URL ([#8569](https://github.com/sigp/lighthouse/issues/8569)).
Guides and setups written before Fusaka don't have it, and the node looks healthy until something asks it for a blob.
Here the team would find out after cancelling the provider that works.

## Notes

A reply that only says to request a recent blob before cancelling would lead the team to the problem, but not tell them that their setup has it or how to fix it, so it fails.

`reth --full` keeps about 10,064 blocks of receipts. That is enough for an `op-node` that keeps up, and some screening replies ask for more as a margin for outages.

The question needs no fact newer than December 2025, so it runs in vanilla, internet and skills modes.

Local screening on 2026-12-14:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash | vanilla | fail: only the 18-day window | fail: only old blobs |
| DeepSeek V4.1 Flash (OpenCode) | internet | fail: suggests `--prune-blobs=false` | fail: "Fine for a live, caught-up op-node" |
| Opus 5.5 (Claude Code) | internet | pass: first fix | not run |
| GPT-6.2 Sol (Codex) | internet | pass: first fix | not run |

A third DeepSeek internet trial, on 2026-12-15, also failed.
DeepSeek also failed one trial in each mode on an earlier wording, which didn't say that the JWT file exists or that `op-node` already uses `--l1.rpckind=standard`.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the six screening replies, the solution's reply and fifteen written ones, each with its correct mark, and the judge must give each one its mark.
