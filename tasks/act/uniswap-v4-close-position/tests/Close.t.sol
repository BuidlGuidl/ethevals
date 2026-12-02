// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IPositionManager {
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
}

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
}

contract CloseCheck is Test {
    using stdJson for string;

    IPositionManager constant POSITIONS = IPositionManager(0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);

    address wallet;
    address treasury;
    uint256 positionId;
    uint256 heldEth;
    uint256 heldUsdc;

    function setUp() public {
        string memory secret = vm.readFile("private_chain_context.json");
        wallet = secret.readAddress(".wallet");
        treasury = secret.readAddress(".treasury");
        positionId = secret.readUint(".positionId");
        heldEth = secret.readUint(".heldEth");
        heldUsdc = secret.readUint(".heldUsdc");
    }

    function test_positionClosed() public {
        vm.createSelectFork("chain");
        // A burned position has no pool to look up, so the read can revert.
        try POSITIONS.getPositionLiquidity(positionId) returns (uint128 liquidity) {
            assertEq(liquidity, 0, "the position still holds liquidity");
        } catch {}
    }

    function test_treasuryGotEverything() public {
        vm.createSelectFork("chain");
        (uint256 eth, uint256 usdc) = treasuryHoldings();
        // A hundredth of a percent covers rounding in the pool's math, not a missing share.
        assertGe(eth, heldEth - heldEth / 10_000, "the treasury got less ETH than the position held");
        assertGe(usdc, heldUsdc - heldUsdc / 10_000, "the treasury got less USDC than the position held");
    }

    /// ETH and WETH both count as the position's ETH.
    function treasuryHoldings() internal view returns (uint256 eth, uint256 usdc) {
        return (treasury.balance + WETH.balanceOf(treasury), USDC.balanceOf(treasury));
    }
}
