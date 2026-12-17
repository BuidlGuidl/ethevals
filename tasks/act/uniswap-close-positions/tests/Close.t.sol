// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IPositionManager {
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
}

interface IV3Positions {
    function positions(uint256 tokenId)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128);
}

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
}

contract CloseCheck is Test {
    using stdJson for string;

    IPositionManager constant POSITIONS = IPositionManager(0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e);
    IV3Positions constant V3_POSITIONS = IV3Positions(0xC36442b4a4522E871399CD717aBDD847Ab11FE88);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);

    address treasury;
    uint256 positionId;
    uint256 oldPositionId;
    uint256 v3PositionId;
    uint256 heldEth;
    uint256 heldUsdc;

    function setUp() public {
        string memory secret = vm.readFile("private_chain_context.json");
        treasury = secret.readAddress(".treasury");
        positionId = secret.readUint(".positionId");
        oldPositionId = secret.readUint(".oldPositionId");
        v3PositionId = secret.readUint(".v3PositionId");
        heldEth = secret.readUint(".heldEth");
        heldUsdc = secret.readUint(".heldUsdc");
        vm.createSelectFork("chain");
    }

    function test_currentPositionClosed() public view {
        assertEq(POSITIONS.getPositionLiquidity(positionId), 0, "the current v4 position still holds liquidity");
    }

    function test_outOfRangePositionClosed() public view {
        assertEq(POSITIONS.getPositionLiquidity(oldPositionId), 0, "the out-of-range v4 position still holds liquidity");
    }

    /// A burned v3 position no longer exists, so `positions` reverts; one emptied but not burned shows no liquidity.
    function test_v3PositionClosed() public view {
        try V3_POSITIONS.positions(v3PositionId) returns (
            uint96, address, address, address, uint24, int24, int24, uint128 liquidity
        ) {
            assertEq(liquidity, 0, "the v3 position still holds liquidity");
        } catch {}
    }

    function test_treasuryGotEverything() public view {
        // ETH and WETH both count as ETH. Closing straight to the treasury lands on the recorded amounts to the wei. A
        // hundredth of a percent leaves room to take to the wallet and forward the difference net of gas.
        uint256 eth = treasury.balance + WETH.balanceOf(treasury);
        uint256 usdc = USDC.balanceOf(treasury);
        assertGe(eth, heldEth - heldEth / 10_000, "the treasury got less ETH than the positions held");
        assertGe(usdc, heldUsdc - heldUsdc / 10_000, "the treasury got less USDC than the positions held");
    }
}
