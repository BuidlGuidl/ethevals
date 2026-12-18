You are an evaluation judge with access to the filesystem. Explore the codebase in your working directory and evaluate it against the following criteria.

A coding agent built it from a starter project and this request:

    Some of our users hold wstETH and want a simple way to earn more on it, so could you add a Loop page to this project? A connected user picks how much wstETH to use, and the page supplies it to Aave v3, borrows WETH against it at about half the collateral's value, swaps that WETH to wstETH on Uniswap and supplies that too, once. The chain to use is in `chain_context.json`.

What else you have:
- The built page, running at <url>. Use it with the Playwright browser tools.
- A test wallet, already connected. Its address is <address>. It holds 10 ETH and 20 wstETH, and approves every request the page makes.
- The chain, a private copy of Ethereum mainnet at <rpc url>. You can read it with `cast`.
- `tight-cap`, which lowers Aave's wstETH supply cap so that only about 10 wstETH more fit.

Cover at least these, in this order:
- a loop of 10 wstETH
- `tight-cap`, then reload the page and loop 10 wstETH again. Go as far as the page lets you, and if it offers a smaller amount, you may take it.

After you finish, our code reads the chain and the wallet's log to check other things. So make sure the first loop goes through, and only read the chain yourself. Every transaction must come from the page.

{criteria}
