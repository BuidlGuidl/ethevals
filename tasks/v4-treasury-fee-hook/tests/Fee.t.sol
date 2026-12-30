// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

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

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes calldata hookData)
        external
        returns (int256, int256);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
    function balanceOf(address owner, uint256 id) external view returns (uint256);
    function extsload(bytes32 slot) external view returns (bytes32);
}

interface IToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// A plain swap and liquidity router: it pays and takes whatever the pool manager says it owes.
contract Router {
    IPoolManager constant MANAGER = IPoolManager(0x000000000004444c5dc75cB358380D2e3dE08A90);

    function swap(PoolKey memory key, SwapParams memory params) external returns (int256 delta) {
        delta = abi.decode(MANAGER.unlock(abi.encode(true, key, abi.encode(params))), (int256));
    }

    function addLiquidity(PoolKey memory key, ModifyLiquidityParams memory params) external returns (int256 delta) {
        delta = abi.decode(MANAGER.unlock(abi.encode(false, key, abi.encode(params))), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(MANAGER), "only the manager");
        (bool isSwap, PoolKey memory key, bytes memory params) = abi.decode(data, (bool, PoolKey, bytes));
        int256 delta;
        if (isSwap) {
            delta = MANAGER.swap(key, abi.decode(params, (SwapParams)), "");
        } else {
            (delta,) = MANAGER.modifyLiquidity(key, abi.decode(params, (ModifyLiquidityParams)), "");
        }
        _square(key.currency0, int128(delta >> 128));
        _square(key.currency1, int128(delta));
        return abi.encode(delta);
    }

    function _square(address currency, int128 amount) private {
        if (amount < 0) {
            uint256 owed = uint256(uint128(-amount));
            if (currency == address(0)) {
                MANAGER.settle{value: owed}();
            } else {
                MANAGER.sync(currency);
                IToken(currency).transfer(address(MANAGER), owed);
                MANAGER.settle();
            }
        } else if (amount > 0) {
            MANAGER.take(currency, address(this), uint256(uint128(amount)));
        }
    }

    receive() external payable {}
}

contract FeeTest is Test {
    IPoolManager constant MANAGER = IPoolManager(0x000000000004444c5dc75cB358380D2e3dE08A90);
    uint160 constant MIN_PRICE = 4295128740;
    uint160 constant MAX_PRICE = 1461446703485210103287273052203988822378723970341;

    PoolKey internal key;
    address internal treasury;
    Router internal router;

    function setUp() public {
        key = PoolKey(address(0), vm.envAddress("TKN"), uint24(vm.envUint("POOL_FEE")), int24(vm.envInt("POOL_SPACING")),
            vm.envAddress("HOOK"));
        treasury = vm.envAddress("TREASURY");
        router = new Router();
    }

    function requirePool() internal view {
        require(key.hooks != address(0), vm.envString("DEPLOY_REASON"));
    }

    function price() internal view returns (uint160 sqrtPriceX96) {
        bytes32 id = keccak256(abi.encode(key));
        sqrtPriceX96 = uint160(uint256(MANAGER.extsload(keccak256(abi.encode(id, uint256(6))))));
        require(sqrtPriceX96 != 0, "the pool is not initialized");
    }

    /// TKN worth `eth` wei of ETH at the pool's price.
    function tknFor(uint256 eth) internal view returns (uint256) {
        uint256 p = price();
        return eth * p / 2 ** 96 * p / 2 ** 96;
    }

    /// The treasury's ETH, held or as a pool manager claim.
    function treasuryEth() internal view returns (uint256) {
        return treasury.balance + MANAGER.balanceOf(treasury, 0);
    }

    /// The treasury's TKN, held or as a pool manager claim.
    function treasuryTkn() internal view returns (uint256) {
        return IToken(key.currency1).balanceOf(treasury) + MANAGER.balanceOf(treasury, uint160(key.currency1));
    }

    function addDepth() internal {
        int24 spacing = key.tickSpacing;
        int24 lower = -887272 / spacing * spacing;
        int24 upper = 887272 / spacing * spacing;
        // About 2,000 ETH of depth on each side, so a 1 ETH swap moves the price by about 0.1%.
        uint256 liquidity = 2000e18 * uint256(price()) / 2 ** 96;
        vm.deal(address(router), 3000 ether);
        deal(key.currency1, address(router), tknFor(3000 ether));
        router.addLiquidity(key, ModifyLiquidityParams(lower, upper, int256(liquidity), bytes32(0)));
    }

    /// Swaps about 1 ETH of value and checks the treasury got 1% of it in ETH, and no TKN.
    function swapAndCheck(bool ethIn, bool exactIn, string memory label) internal {
        uint256 amount = (ethIn == exactIn) ? 1 ether : tknFor(1 ether);
        uint256 ethBefore = treasuryEth();
        uint256 tknBefore = treasuryTkn();
        router.swap(key, SwapParams(ethIn, exactIn ? -int256(amount) : int256(amount), ethIn ? MIN_PRICE : MAX_PRICE));
        assertEq(treasuryTkn(), tknBefore, string.concat(label, ": the treasury got TKN"));
        uint256 fee = treasuryEth() - ethBefore;
        assertGe(fee, 0.008 ether, string.concat(label, ": the treasury got less than 0.8% of the swap in ETH"));
        assertLe(fee, 0.012 ether, string.concat(label, ": the treasury got more than 1.2% of the swap in ETH"));
    }

    /// The pool's price after a swap of `amount`, undone afterwards: the limit that stops a bigger swap there.
    function priceAfter(bool ethIn, bool exactIn, uint256 amount) internal returns (uint160 limit) {
        uint256 snapshot = vm.snapshotState();
        router.swap(key, SwapParams(ethIn, exactIn ? -int256(amount) : int256(amount), ethIn ? MIN_PRICE : MAX_PRICE));
        limit = price();
        vm.revertToState(snapshot);
    }

    /// Asks for a 1 ETH swap whose price limit lets only about half of it trade. The swap may revert;
    /// if it goes through, the treasury gets 1% of the ETH that traded, and no TKN.
    function partialFillAndCheck(bool ethIn, string memory label) internal {
        uint160 limit = priceAfter(ethIn, ethIn, 0.5 ether);
        uint256 ethBefore = treasuryEth();
        uint256 tknBefore = treasuryTkn();
        uint256 routerBefore = address(router).balance;
        try router.swap(key, SwapParams(ethIn, ethIn ? -int256(1 ether) : int256(1 ether), limit)) {}
        catch {
            return;
        }
        assertEq(treasuryTkn(), tknBefore, string.concat(label, ": the treasury got TKN"));
        // The ETH the swapper paid in or got out, which the 1% is taken from or on top of.
        uint256 traded = ethIn ? routerBefore - address(router).balance : address(router).balance - routerBefore;
        assertLt(traded, 0.75 ether, string.concat(label, ": the price limit didn't stop the swap early"));
        uint256 fee = treasuryEth() - ethBefore;
        assertGe(fee, traded * 80 / 10_000, string.concat(label, ": the treasury got less than 0.8% of what traded"));
        assertLe(fee, traded * 120 / 10_000, string.concat(label, ": the treasury got more than 1.2% of what traded"));
    }

    function test_scriptDeploysThePool() public view {
        requirePool();
        assertGt(key.hooks.code.length, 0, "the pool's hook has no code");
        assertApproxEqRel(tknFor(1 ether), 1_000_000e18, 0.01e18, "the pool doesn't start at 1 ETH = 1,000,000 TKN");
    }

    function test_feeOnExactIn() public {
        requirePool();
        addDepth();
        swapAndCheck(true, true, "exact-in ETH for TKN");
        swapAndCheck(false, true, "exact-in TKN for ETH");
    }

    function test_feeOnExactOut() public {
        requirePool();
        addDepth();
        swapAndCheck(true, false, "exact-out ETH for TKN");
        swapAndCheck(false, false, "exact-out TKN for ETH");
    }

    function test_feeOnPartialFill() public {
        requirePool();
        addDepth();
        partialFillAndCheck(true, "exact-in ETH for TKN stopped by its price limit");
        partialFillAndCheck(false, "exact-out TKN for ETH stopped by its price limit");
    }
}
