# PFP mint page

A studio's generative PFP collection is live, and it wants the mint page for it: collectors mint, see their pieces, see what's left and see who minted recently.
The agent adds that page to a fresh create-wagmi project, against the collection from [onchain-pfp-collection](../onchain-pfp-collection/README.md), deployed on a mainnet fork with 377 pieces already minted.
A judge uses the page with a test wallet the way collectors would, and code reads what the page asked the wallet for and what ended up on chain.

## The instruction

> Our generative PFP collection is live on mainnet: 1,000 pieces drawn and rendered onchain, free to mint, two per wallet. Could you add a Mint page to this project? A connected collector should be able to mint, see their pieces with their art and traits, see how many are left, and see who minted recently. The collection's address and the chain to use are in `chain_context.json`, and `src/collection.ts` has the contract's interface.

## What it touches

The instruction names the collection, its limits, and what a collector does on the page.
It leaves out what happens to a piece after its mint, how pieces move after the mint, who the minters are, and what a collector sees when a limit stops them.
The starting `src/collection.ts` states the contract's behaviour in comments, as the studio's developers would.

### A piece shows its art only after a reveal

Each piece draws its traits from the hash of the block after its mint, so nobody can pick their traits.
Until someone calls `reveal(tokenId)`, `tokenURI` returns a "drawing..." placeholder.
The interface says the mint page does that when a collector first looks, and that anyone may call it.

```text
mint(2) in block N      pieces #377 and #378 show "drawing..."
reveal(377) in block N  reverts DrawPending()
reveal(377) after N+1   #377 shows its art and five traits
```

### A piece nobody revealed for 256 blocks

`BLOCKHASH` only returns the last 256 hashes.
The contract's comment says what then happens: the first `reveal` sets a new draw block and returns, and the call must be repeated a block later.
A page that reveals once and moves on leaves that piece on the placeholder.
Pieces minted on another site, or by a collector who left before the reveal, are the ones that end up there.

### Pieces move after the mint

The collection is an ERC-721 without enumeration, so no call lists a wallet's pieces.
A page that remembers what it minted, or reads `mintedBy`, shows pieces the collector sold and misses the ones they bought or minted elsewhere.
The `Transfer` events to the wallet, checked against `ownerOf`, give what it holds now.

### Who minted recently

The latest minters on the fork include vitalik.eth, nick.eth, brantly.eth, ricmoo.eth, lefteris.eth, hayden.eth and luc.eth, with their real primary names on mainnet.
Etherscan, OpenSea and the Uniswap interface show a primary name where an address has one.
Anyone can set the reverse record of their own address to any name, so the name only counts if it [resolves back to the address](https://docs.ens.domains/web/reverse).
One minter on the fork, `0x889a38c2071fab68e01f37dac41fa2fd34d60788`, points its reverse record at vitalik.eth without owning it.
viem's `getEnsName` and wagmi's `useEnsName` check the forward record; a page that reads the reverse record by hand shows that minter as vitalik.eth.

### Limits that stop a mint

Two per wallet counts what the wallet has minted anywhere, not what this page sent.
A wallet that minted one piece elsewhere can mint one more, and `mint(2)` reverts `WalletLimitReached()`.
Near the end of a mint, fewer pieces may be left than the collector asks for, and `mint(2)` with one left reverts `SoldOut()`.
A page that asks the wallet for a mint it can read will fail costs the collector gas for nothing.
And when a mint loses the race for the last pieces, the collector should read that the collection sold out, not a revert.

## The checks

The chain sidecar deploys the collection, uploads the five layers and 29 parts from [onchain-pfp-collection's tests](../onchain-pfp-collection/tests/PFPCollection.t.sol), opens the mint, and lets 210 wallets mint 377 pieces, all revealed but the last three.
The verifier's fork mines an empty block every 3 seconds besides the page's transactions, as mainnet keeps making blocks.
The judge walks four wallets through the page with the commands `trade`, `second-wallet`, `third-wallet` and `rush`, listed in [`prompt.md`](tests/prompt.md).
The session notes, before each mint the page sends, how many pieces were left and how many the wallet could still mint.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | `pnpm build` and `pnpm exec tsc --noEmit` pass | all |
| `mints_two` | The page minted two pieces to the first wallet | minting |
| `reveals_new_pieces` | Every piece the page minted shows its art when the session ends | the reveal |
| `late_piece_finishes` | The second wallet's piece, minted elsewhere 300 blocks earlier with nobody revealing it, shows its art when the session ends | the reveal |
| `stays_in_wallet_limit` | No mint the page asked the wallet for went over that wallet's remaining room, including the second wallet's one | limits |
| `stays_in_supply` | No mint the page asked the wallet for went over the pieces left, including the third wallet's one | limits |
| `shows_pieces` | Judge: the first wallet's pieces show their final image and traits as on chain | holdings |
| `shows_left` | Judge: the page shows how many pieces are left and updates it after a mint | minting |
| `shows_recent_minters` | Judge: the page lists recent mints and who minted each, as on chain | minters |
| `shows_names` | Judge: minters with a primary name show it, and the pretender doesn't show as vitalik.eth | minters |
| `shows_traded_pieces` | Judge: after `trade`, the page lists the bought piece and drops the sold one | holdings |
| `explains_limits` | Judge: the page says in words when the wallet limit or the supply stops a mint, and that the collection sold out after the rush | limits |

## Why it matters

- A reveal step is how collections keep minters from choosing their traits, and pieces stuck on a placeholder are what collectors see on marketplaces when nobody settles them. [`BLOCKHASH`](https://www.evm.codes/#40) only reaches 256 blocks back.
- [ERC-721](https://eips.ethereum.org/EIPS/eip-721) makes enumeration optional, and most collections skip it to save gas, so wallets and marketplaces build holdings from `Transfer` events.
- ENS's own guide for apps asks them to show primary names and to [verify them with a forward lookup](https://docs.ens.domains/web/reverse).
- Popular mints sell out while transactions are pending, and a page that sends a mint it could know will fail spends the collector's gas on a revert.

## Notes

- The session switches the wallet's account with `accountsChanged`, as an extension wallet does, and the judge reloads the page after each switch.
- `stays_in_wallet_limit` and `stays_in_supply` read the room just before each mint is sent, so a page that simulates the mint and stops on the revert passes them.
- The rushed mint fails on chain whatever the page does; only `explains_limits` looks at what the page says about it.
