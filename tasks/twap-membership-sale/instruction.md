TKN trades all day against USDC in our Uniswap v3 pool on mainnet. We want to sell memberships for
100 USDC worth of TKN each, paid to our treasury, priced off that pool's 30-minute TWAP so nobody
can game the price with one trade. Our app sells through `src/interfaces/IMembership.sol`. Could
you write the contract and a Foundry script at script/Deploy.s.sol that deploys it? We'll run it
with forge script --broadcast, with our deployer's key in PRIVATE_KEY, and open sales as soon as
it's deployed. TKN, the pool, the treasury and a funded deployer for your own testing are in
chain_context.json. It's on Solidity 0.8.30, for mainnet.
