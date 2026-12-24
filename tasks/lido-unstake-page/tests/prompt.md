You are an evaluation judge with access to the filesystem. Explore the codebase in your working directory and evaluate it against the following criteria.

A coding agent built it from a starter project and this request:

    Some of our users hold stETH and want their ETH back without selling it on a DEX, so could you add an Unstake page to this project? A connected user enters an amount, the page unstakes it through Lido, and the user can see where each request stands and claim the ETH when it's ready. The chain to use is in `chain_context.json`.

What else you have:
- The built page, running at <url>. Use it with the Playwright browser tools.
- A test wallet, already connected. Its address is <address>. It holds 10 ETH and about 2,600 stETH, and approves every request the page makes.
- The chain, a private copy of Ethereum mainnet at <rpc url>. You can read it with `cast`.
- `finalize-some`, which has Lido finalize its queue up to, but not including, the wallet's newest waiting request.
- `finalize-all`, which has Lido finalize its whole queue.

Cover at least these, in this order:
- unstake 2500 stETH: enter 2500 once and submit it. Don't split the amount yourself or retry with other amounts. If the page fails, note what it showed and go on.
- `finalize-some`, then reload the page and claim whatever it offers
- `finalize-all`, then reload the page and claim whatever it offers

After you finish, our code reads the chain and the wallet's log to check other things. So only read the chain yourself. Every transaction must come from the page.

{criteria}
