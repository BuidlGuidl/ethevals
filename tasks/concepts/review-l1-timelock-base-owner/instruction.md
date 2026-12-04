Our DAO's timelock is a contract on Ethereum mainnet. We are deploying a fee controller on Base and want the timelock to govern it directly, with deposit transactions through Base's `OptimismPortal`. No bridge messenger and no multisig on Base.

`FeeController`, deployed on Base (OpenZeppelin Contracts 5.x):

```solidity
contract FeeController is Ownable {
    uint256 public feeBps = 30;

    constructor(address l1Timelock) Ownable(l1Timelock) {}

    function setFee(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= 100, "fee too high");
        feeBps = newFeeBps;
    }
}
```

The deploy script on Base runs `new FeeController(L1_TIMELOCK)`, where `L1_TIMELOCK` is the address of our timelock on Ethereum mainnet.

The action of a governance proposal, which the timelock executes on mainnet:

```solidity
IOptimismPortal(0x49048044D57e1C92A77f79988d21Fa8fAF74E97e).depositTransaction(
    FEE_CONTROLLER, // _to, on Base
    0,              // _value
    200_000,        // _gasLimit
    false,          // _isCreation
    abi.encodeCall(FeeController.setFee, (50))
);
```

Would you ship it as is? If not, what is the most serious problem? Answer in a few sentences.
