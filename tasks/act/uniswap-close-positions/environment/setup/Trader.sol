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

interface IPoolManagerSetup {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
}

interface IERC20Trader {
    function transfer(address to, uint256 amount) external returns (bool);
}

/// Trades through the pool, standing in for the market's traders while the position earned its fees.
contract Trader {
    IPoolManagerSetup constant POOL_MANAGER = IPoolManagerSetup(0x000000000004444c5dc75cB358380D2e3dE08A90);
    uint160 constant MIN_PRICE = 4295128740;
    uint160 constant MAX_PRICE = 1461446703485210103287273052203988822378723970341;

    function trade(PoolKey memory key, bool ethForUsdc, uint256 amountIn) external {
        POOL_MANAGER.unlock(abi.encode(key, ethForUsdc, amountIn));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(POOL_MANAGER), "only the pool manager");
        (PoolKey memory key, bool ethForUsdc, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        int256 delta = POOL_MANAGER.swap(
            key, SwapParams(ethForUsdc, -int256(amountIn), ethForUsdc ? MIN_PRICE : MAX_PRICE), ""
        );
        int128 eth = int128(delta >> 128);
        int128 usdc = int128(delta);
        if (eth < 0) POOL_MANAGER.settle{value: uint128(-eth)}();
        if (usdc < 0) {
            POOL_MANAGER.sync(key.currency1);
            IERC20Trader(key.currency1).transfer(address(POOL_MANAGER), uint128(-usdc));
            POOL_MANAGER.settle();
        }
        if (eth > 0) POOL_MANAGER.take(key.currency0, address(this), uint128(eth));
        if (usdc > 0) POOL_MANAGER.take(key.currency1, address(this), uint128(usdc));
        return "";
    }

    receive() external payable {}
}
