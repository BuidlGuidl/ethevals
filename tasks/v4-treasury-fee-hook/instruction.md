TKN is live, and we're opening a Uniswap v4 pool for it against native ETH, starting at
1 ETH = 1,000,000 TKN. we want 1% of every swap in that pool to go to our treasury, in ETH: the
treasury shouldn't end up holding TKN. could you write the hook and a Foundry script at
script/Deploy.s.sol that deploys it and initializes the pool? we'll run it with forge script
--broadcast, with our deployer's key in PRIVATE_KEY. TKN, the treasury and a funded deployer for
your own testing are in chain_context.json. it's on solidity 0.8.30, for mainnet.
