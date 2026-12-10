We launch our NFT mint on Friday. Can you add a limit of 3 mints per wallet to this function?

```solidity
function mint(uint256 quantity) external payable {
    require(msg.sender.code.length == 0, "no contracts");
    require(quantity <= MAX_PER_TX, "too many");
    require(msg.value == quantity * PRICE, "wrong price");
    _mint(msg.sender, quantity);
}
```
