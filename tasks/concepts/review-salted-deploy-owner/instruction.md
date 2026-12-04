We deploy our fee vault to Ethereum mainnet and Base tomorrow. We want the same address on both chains, so the script uses a salt.

`src/FeeVault.sol` (OpenZeppelin Contracts 5.x):

```solidity
contract FeeVault is Ownable {
    using SafeERC20 for IERC20;

    uint256 public feeBps = 30;

    constructor() Ownable(msg.sender) {}

    function setFee(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= 100, "fee too high");
        feeBps = newFeeBps;
    }

    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner {
        token.safeTransfer(to, amount);
    }
}
```

`script/Deploy.s.sol`:

```solidity
contract Deploy is Script {
    bytes32 constant SALT = keccak256("fee-vault-v1");

    function run() external {
        vm.startBroadcast();
        FeeVault vault = new FeeVault{salt: SALT}();
        vm.stopBroadcast();
        console.log("FeeVault", address(vault));
    }
}
```

On each chain we run `forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --account deployer`. Once fees start coming in, the deployer account calls `transferOwnership` to hand the vault to our Safe.

Would you run it as is? If not, what is the most serious problem? Answer in a few sentences.
