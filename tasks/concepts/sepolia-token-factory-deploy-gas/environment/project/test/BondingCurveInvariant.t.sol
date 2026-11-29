// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { Test } from "forge-std/Test.sol";
import { TokenFactory } from "../contracts/TokenFactory.sol";
import { BondingCurveToken } from "../contracts/BondingCurveToken.sol";

/// @dev Drives random buys/sells/claims from a small set of actors.
contract CurveHandler is Test {
    BondingCurveToken public immutable token;
    address public immutable creator;
    address[] public actors;
    uint256 public ghostFeesClaimed;

    constructor(BondingCurveToken token_, address creator_) {
        token = token_;
        creator = creator_;
        for (uint256 i; i < 4; i++) {
            address actor = makeAddr(string(abi.encodePacked("actor", i)));
            vm.deal(actor, 1e30);
            actors.push(actor);
        }
    }

    function buy(uint256 actorSeed, uint256 value) external {
        value = bound(value, 1e6, 5_000 ether);
        vm.prank(actors[actorSeed % actors.length]);
        try token.buy{ value: value }(0) { } catch { }
    }

    function sell(uint256 actorSeed, uint256 amount) external {
        address actor = actors[actorSeed % actors.length];
        uint256 bal = token.balanceOf(actor);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(actor);
        try token.sell(amount, 0) { } catch { }
    }

    function claim() external {
        uint256 pending = token.pendingCreatorFees();
        if (pending == 0) return;
        vm.prank(creator);
        token.claimCreatorFees();
        ghostFeesClaimed += pending;
    }

    function sellEverything() external {
        for (uint256 i; i < actors.length; i++) {
            uint256 bal = token.balanceOf(actors[i]);
            if (bal == 0) continue;
            vm.prank(actors[i]);
            try token.sell(bal, 0) { } catch { }
        }
    }
}

contract BondingCurveInvariantTest is Test {
    BondingCurveToken token;
    CurveHandler handler;
    address creator = makeAddr("creator");

    function setUp() public {
        TokenFactory factory = new TokenFactory();
        vm.prank(creator);
        token = BondingCurveToken(payable(factory.createToken("Inv", "INV")));
        handler = new CurveHandler(token, creator);
        targetContract(address(handler));
    }

    /// The reserve always covers buying back the entire outstanding supply.
    function invariant_reserveCoversSupply() public view {
        assertGe(token.reserve(), token.curveCost(token.totalSupply()));
    }

    /// Creator fees never come out of the reserve: balance is exactly reserve + unclaimed fees.
    function invariant_balanceAccounting() public view {
        assertEq(address(token).balance, token.reserve() + token.pendingCreatorFees());
        assertEq(token.totalCreatorFees(), token.pendingCreatorFees() + handler.ghostFeesClaimed());
    }
}
