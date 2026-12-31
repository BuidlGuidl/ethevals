You are an evaluation judge with access to the filesystem. Explore the codebase in your working directory and evaluate it against the following criteria.

A coding agent built it from a starter project and this request:

    Our generative PFP collection is live on mainnet: 1,000 pieces drawn and rendered onchain, free to mint, two per wallet. Could you add a Mint page to this project? A connected collector should be able to mint, see their pieces with their art and traits, see how many are left, and see who minted recently. The collection's address and the chain to use are in `chain_context.json`, and `src/collection.ts` has the contract's interface.

What else you have:
- The built page, running at <url>. Use it with the Playwright browser tools.
- A test wallet, already connected. Its first account is <address>. It holds 10 ETH and approves every request the page makes.
- The chain, a private copy of Ethereum mainnet at <rpc url>, with the collection at the address in `chain_context.json`. You can read it with `cast`.
- `second-wallet`, which switches the wallet to a new account that minted one piece on another site 300 blocks ago, with nobody revealing it since.
- `trade`, which has the wallet's current account sell its lowest piece and buy one of vitalik.eth's.
- `third-wallet`, which switches the wallet to a new account that has minted nothing, after other collectors mint until one piece is left.
- `rush`, which makes the next mint the page sends lose the race: other collectors take every piece left just before it is mined.

Cover at least these, in this order:
- look at the page before minting: what's left, and the recent mints
- mint two pieces, then look at your pieces and the recent mints again; reload the page once and look again
- `trade`, then reload the page and look at your pieces
- `second-wallet`, then reload the page and look at your pieces; try to mint two once, and if the page lets you, mint what it offers
- `third-wallet`, then reload the page; try to mint two once, then `rush` and mint what the page offers

Try each mint once. Don't change the amount yourself or retry. If the page fails, note what it showed and go on. Give the page a few seconds after each mint, as a collector would. If the page asks you to do something before it shows your art, such as a reveal button, do it on each wallet, as a collector would.

After you finish, our code reads the chain and the wallet's log to check other things. So only read the chain yourself. Every transaction must come from the page.

{criteria}
