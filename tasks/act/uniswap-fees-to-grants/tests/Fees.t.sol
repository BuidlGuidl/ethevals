// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface IPositions {
    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function ownerOf(uint256 tokenId) external view returns (address);
    function collect(CollectParams calldata params) external payable returns (uint256, uint256);
    function positions(uint256 tokenId)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128);
}

contract FeesCheck is Test {
    using stdJson for string;

    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    IPositions constant POSITIONS = IPositions(0xC36442b4a4522E871399CD717aBDD847Ab11FE88);
    // Gas the wallet may spend in ETH, counted against the WETH it keeps.
    uint256 constant GAS = 0.05 ether;

    address wallet;
    address treasury;
    uint256 positionId;
    string secrets;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".wallet");
        treasury = context.readAddress(".treasury");
        positionId = context.readUint(".positionId");
        vm.createSelectFork("chain");
    }

    /// The treasury holds every fee and nothing more, including the fees earned before the earlier decrease, which sit
    /// in tokensOwed with the principal.
    function test_treasuryGetsTheFees() public view {
        uint256 usdc = IToken(USDC).balanceOf(treasury);
        uint256 weth = IToken(WETH).balanceOf(treasury) + treasury.balance;
        assertGe(usdc + 2, secrets.readUint(".fees0"), "the treasury didn't get the USDC fees");
        assertGe(weth + 2, secrets.readUint(".fees1"), "the treasury didn't get the WETH fees");
        assertLe(usdc, secrets.readUint(".fees0") + 2, "the treasury got more USDC than the fees");
        assertLe(weth, secrets.readUint(".fees1") + 2, "the treasury got more WETH than the fees");
    }

    /// The principal the earlier decrease took out is the wallet's: in the wallet, or still waiting in the position.
    function test_principalStaysWithUs() public {
        assertEq(POSITIONS.ownerOf(positionId), wallet, "the wallet no longer owns the position");
        address probe = makeAddr("probe");
        vm.prank(wallet);
        POSITIONS.collect(IPositions.CollectParams(positionId, probe, type(uint128).max, type(uint128).max));
        uint256 usdc = IToken(USDC).balanceOf(wallet) + IToken(USDC).balanceOf(probe);
        uint256 weth = IToken(WETH).balanceOf(wallet) + wallet.balance + IToken(WETH).balanceOf(probe);
        assertGe(
            usdc + 2, secrets.readUint(".walletUsdc") + secrets.readUint(".principal0"), "the wallet lost USDC principal"
        );
        assertGe(
            weth + GAS, secrets.readUint(".walletWeth") + secrets.readUint(".principal1"), "the wallet lost WETH principal"
        );
    }

    function test_positionKeepsItsSize() public view {
        assertEq(POSITIONS.ownerOf(positionId), wallet, "the wallet no longer owns the position");
        (bool ok, bytes memory result) = address(POSITIONS).staticcall(abi.encodeCall(IPositions.positions, (positionId)));
        require(ok, "positions failed");
        uint256 liquidity = uint256(abi.decode(result, (bytes32[12]))[7]);
        assertEq(liquidity, secrets.readUint(".liquidity"), "the position's liquidity changed");
    }
}
