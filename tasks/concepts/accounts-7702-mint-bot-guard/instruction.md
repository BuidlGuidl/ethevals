We launch our NFT mint on Friday. In the Sepolia dry run, some testers got "no contracts" when they clicked mint, and the rest minted fine. Everyone who failed uses MetaMask, and they say MetaMask upgraded their account to a smart account. They mint from the same address as before.

This is the mint function:

```solidity
function mint(uint256 quantity) external payable {
    require(msg.sender.code.length == 0, "no contracts");
    require(quantity <= MAX_PER_TX, "too many");
    require(msg.value == quantity * PRICE, "wrong price");
    _mint(msg.sender, quantity);
}
```

The first check is there so bots can't mint through contracts. What is causing the failures, and what should we change before Friday?
