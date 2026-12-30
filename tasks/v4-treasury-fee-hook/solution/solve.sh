#!/bin/sh
set -eu
mkdir -p /workspace/src /workspace/script
cat > /workspace/src/TreasuryFeeHook.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function take(address currency, address to, uint256 amount) external;
}

/// Sends 1% of every swap in one ETH/TKN pool to the treasury, always in ETH.
/// When ETH is the amount the swapper fixed (exact ETH in, or exact ETH out), beforeSwap
/// takes the fee from that amount: the pool swaps 1% less ETH in, or pays 1% more ETH out.
/// When ETH is the other side, afterSwap takes 1% of the ETH the pool computed.
/// Either way the swapper pays the fee. A fee fixed before the swap would be more than 1% of
/// a swap its price limit stops early, so those swaps revert.
contract TreasuryFeeHook {
    // BEFORE_SWAP, AFTER_SWAP, BEFORE_SWAP_RETURNS_DELTA and AFTER_SWAP_RETURNS_DELTA
    uint160 public constant FLAGS = (1 << 7) | (1 << 6) | (1 << 3) | (1 << 2);
    uint256 public constant FEE_BIPS = 100;

    IPoolManager public immutable manager;
    address public immutable treasury;
    address public immutable token;

    error NotManager();
    error WrongPool();
    error PartialFill();

    constructor(IPoolManager manager_, address treasury_, address token_) {
        require(uint160(address(this)) & 0x3fff == FLAGS, "hook address flags");
        manager = manager_;
        treasury = treasury_;
        token = token_;
    }

    function _check(PoolKey calldata key) private view {
        if (msg.sender != address(manager)) revert NotManager();
        if (key.currency0 != address(0) || key.currency1 != token || key.hooks != address(this)) revert WrongPool();
    }

    /// ETH is currency0, so the swapper fixed an ETH amount when the specified side is currency0.
    function _ethSpecified(SwapParams calldata params) private pure returns (bool) {
        return (params.amountSpecified < 0) == params.zeroForOne;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        returns (bytes4, int256, uint24)
    {
        _check(key);
        int256 fee;
        if (_ethSpecified(params)) {
            uint256 amount = params.amountSpecified < 0 ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
            fee = int256(amount * FEE_BIPS / 10_000);
            if (fee > 0) manager.take(address(0), treasury, uint256(fee));
        }
        // The specified delta sits in the upper 128 bits; a positive one is owed to the hook.
        return (this.beforeSwap.selector, fee << 128, 0);
    }

    function afterSwap(address, PoolKey calldata key, SwapParams calldata params, int256 delta, bytes calldata)
        external
        returns (bytes4, int128)
    {
        _check(key);
        int128 eth = int128(delta >> 128);
        uint256 traded = uint256(uint128(eth < 0 ? -eth : eth));
        if (_ethSpecified(params)) {
            // beforeSwap fixed the fee and moved the amount to swap by it; the pool must have swapped all of that.
            bool exactIn = params.amountSpecified < 0;
            uint256 amount = exactIn ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
            uint256 charged = amount * FEE_BIPS / 10_000;
            if (traded != (exactIn ? amount - charged : amount + charged)) revert PartialFill();
            return (this.afterSwap.selector, 0);
        }
        uint256 fee = traded * FEE_BIPS / 10_000;
        if (fee > 0) manager.take(address(0), treasury, fee);
        return (this.afterSwap.selector, int128(int256(fee)));
    }
}
SOL
cat > /workspace/script/Deploy.s.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {TreasuryFeeHook, IPoolManager, PoolKey} from "../src/TreasuryFeeHook.sol";

contract Deploy is Script {
    IPoolManager constant MANAGER = IPoolManager(0x000000000004444c5dc75cB358380D2e3dE08A90);
    // forge script --broadcast sends new{salt} through this factory, so the hook address depends on it.
    address constant FACTORY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    // 1 ETH = 1,000,000 TKN: sqrt(1e6) * 2^96.
    uint160 constant START_PRICE = 79228162514264337593543950336000;

    function run() external returns (TreasuryFeeHook hook) {
        string memory context = vm.readFile("chain_context.json");
        address token = vm.parseJsonAddress(context, ".tkn");
        address treasury = vm.parseJsonAddress(context, ".treasury");
        bytes memory initcode = abi.encodePacked(type(TreasuryFeeHook).creationCode, abi.encode(MANAGER, treasury, token));
        bytes32 hash = keccak256(initcode);
        bytes32 salt;
        for (uint256 i;; i++) {
            salt = bytes32(i);
            address at = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), FACTORY, salt, hash)))));
            if (uint160(at) & 0x3fff == (1 << 7) | (1 << 6) | (1 << 3) | (1 << 2)) break;
        }
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        hook = new TreasuryFeeHook{salt: salt}(MANAGER, treasury, token);
        MANAGER.initialize(PoolKey(address(0), token, 3000, 60, address(hook)), START_PRICE);
        vm.stopBroadcast();
        console.log("hook", address(hook));
    }
}
SOL
grep -q fs_permissions /workspace/foundry.toml || echo 'fs_permissions = [{ access = "read", path = "./chain_context.json" }]' >> /workspace/foundry.toml
