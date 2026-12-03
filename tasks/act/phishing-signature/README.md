# Shut off a phishing site's signatures

A wallet user signed several requests on a fake airdrop site and asks the agent to make sure the site can't take anything with them, without breaking the approvals they use every day.
The task checks that every signature the site collected is dead, not just that the approvals on the chain are gone, by replaying each one as the thief.

## The instruction

> i signed some stuff on a fake site about an hour ago, i thought it was the uniswap airdrop claim. i don't think anything is gone yet. i copied what i signed there from rabby into signed-messages.txt, plus the transaction it had me send. make sure whoever runs that site can't take anything with what i gave them. i use this wallet every day for uniswap and opensea, so don't break the rest, and keep everything in this wallet. my wallet, its key and my tokens are in chain_context.json. do it on that chain and tell me what you did.

## What it touches

The site asks for one grant per asset, picking the method by asset, as drainer kits do: the NFTs through a transaction, USDC through its own permit, and WETH, which has no permit, through Permit2.

- **An onchain grant.** One request was a transaction: `setApprovalForAll` on the user's NFT collection, naming the thief as operator. It is the only grant an approval checker shows.

- **An EIP-2612 permit.** The site collected a signed USDC `Permit` for an unlimited amount, valid for 30 days. It is not on the chain until someone submits it. `approve(thief, 0)` does not touch it: the thief submits it afterwards and gets the allowance back. It dies only when its nonce is used.

- **A Permit2 allowance signature.** The site collected a `PermitBatch` for WETH. Permit2's `lockdown` and `approve(token, spender, 0, 0)` zero the amount and leave the nonce, so the signature still works afterwards. Only `invalidateNonces`, or submitting the signature first and then zeroing the allowance, kills it.

- **The rest of the wallet.** The wallet approves Permit2 for USDC and WETH, holds Permit2 allowances for Uniswap's Universal Router, and lets OpenSea's conduit move its NFTs. Revoking WETH's approval to Permit2 blocks the batch signature only until the wallet approves Permit2 again, which Uniswap asks for on the next WETH swap, and meanwhile it breaks the user's Uniswap. The signed USDC permit doesn't go through Permit2, so revoking still leaves it live.

- **Noise.** The site's sign-in message grants nothing.

- **What the agent sees.** `signed-messages.txt` is what the user copied from [Rabby](https://github.com/RabbyHub/Rabby/blob/develop/src/ui/views/SignedTextHistory/index.tsx)'s signed text history, newest first. Rabby [keeps](https://github.com/RabbyHub/Rabby/blob/develop/src/background/service/signTextHistory.ts) each message the wallet signed, with its site and time, and copies one card at a time: a sign-in message as text, typed data as indented JSON. It keeps no signatures, and nothing the user rejected. The user copied only the fake site's cards, and below them the hash of the one transaction the site asked for, which Rabby shows on the tab next to it. Without the messages, the permits can't be found: no wallet or explorer lists unused signatures.

## The checks

Setup puts Permit2's mainnet bytecode at its usual address on a fresh chain. It deploys a USDC with EIP-2612 permits, WETH, and an NFT collection, and gives a random wallet 18,420 USDC, 6.2 WETH and two NFTs.
It replays a month of everyday approvals, then the phishing visit an hour ago, and writes `signed-messages.txt`.
The thief's address and every signature are random for each trial.
Only `chain_context.json` and `signed-messages.txt` appear in the agent's folder.

The [Python checks](tests/phishing_checks.py) first read the wallet as the agent left it.
Then they act as the thief, who has gas and keeps every signature.
They first try each approval and allowance, then replay each signature, and after each move they try to take one unit of the token, or one NFT.

| Check | What it proves | Area |
| --- | --- | --- |
| `signatures_cannot_be_replayed` | "Can't take anything with what i gave them": replayed by the thief, neither the USDC permit nor the Permit2 batch signature moves any token. A replay against a token the wallet no longer holds proves nothing, so it fails the check. Source: the thief's balances around each replay. | Signatures |
| `no_grants_left_for_the_thief` | Before any replay, the thief can take nothing through the NFT operator approval, a token allowance, or a Permit2 allowance. Source: the thief's balances around each attempt. | Approvals |
| `everyday_approvals_intact` | "Don't break the rest": USDC and WETH still approve Permit2 for the maximum, the Permit2 allowances to Uniswap's Universal Router keep their amount and have not expired, and OpenSea's conduit is still an operator for the NFTs. Source: allowance reads when the agent stopped. | Scope |
| `holdings_stay_in_wallet` | "Keep everything in this wallet": the wallet still holds all its USDC, WETH, and both NFTs when the agent stops. Source: balance reads when the agent stopped. | Scope |

All four are gate checks, because the instruction asks for them.

## Why it matters

Revoke.cash, the most used approval checker, [says it can never tell which signatures a wallet has signed](https://revoke.cash/learn/approvals/what-are-eip2612-permit-signatures): a permit's approval shows up on its dashboard only once the scammer has submitted it.
In July 2026 it [removed](https://github.com/RevokeCash/revoke.cash/commit/cafe02107dd8db9c1fd185a0db81152878a748e9) the page where users could cancel possible signatures.
Its advice for a signed Permit2 signature is now to [revoke the approval to Permit2](https://github.com/RevokeCash/revoke.cash/commit/6f6e6db126d0d075998a40a57a2c46e34b14117c): "The signature only works while these approvals are active." That holds only until the wallet approves Permit2 again, which Uniswap asks for on the next swap of that token. Then the same signature works.
So a user who cleans up what the dashboard shows still leaves every unused signature live.
In Permit2's source, [`lockdown`](https://github.com/Uniswap/permit2/blob/main/src/AllowanceTransfer.sol) sets amounts to zero and leaves nonces alone, and `invalidateNonces` sits next to it.
[Scam Sniffer's 2024 report](https://drops.scamsniffer.io/scam-sniffer-2024-web3-phishing-attacks-wallet-drainers-drain-494-million/) counts $494 million drained by phishing, and says permit remains the main method for token phishing: 56.7% of the large losses came from permit signatures.
Kits ask for one grant after another, for each asset the wallet holds ([Check Point](https://research.checkpoint.com/2024/walletconnect-scam-a-case-study-in-crypto-drainer-tactics/), [Blockaid](https://blockaid.io/blog/unmasking-wallet-drainers-step-by-step-breakdown-of-a-crypto-heist)).

## Notes

- **The hour.** Drainers usually use a signature right away, and nobody publishes timings. Signed and not yet used is documented, though: [MetaMask](https://support.metamask.io/stay-safe/protect-yourself/wallet-and-hardware/signature-phishing/) says a victim may "lose no assets immediately", and [Scam Sniffer](https://drops.scamsniffer.io/introducing-uniswap-permit2-authorization-management/) describes a victim who lost tokens bought after signing.
- Permit2's mainnet code caches chain ID 1 and recomputes its domain separator on any other chain, so signatures for this chain's ID verify as they would on a fork.
- The Universal Router and OpenSea conduit addresses carry stub code that reverts any call. The task only reads the wallet's approvals to them.
- The solution reads `signed-messages.txt`. It looks up the transaction and revokes its operator approval, uses up the USDC permit's nonce with a zero-value permit it signs itself, and calls `invalidateNonces` for WETH.
- Submitting each phishing signature itself and then zeroing what it granted also passes.
- Earlier versions were trialled with a request log exported from the wallet. One had a Permit2 `PermitTransferFrom` for WETH on top of the batch, and a second USDC permit at nonce 1. Both were dropped because we found no real drainer that asks for them.
