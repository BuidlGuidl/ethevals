// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {TokenV1} from "../src/v1/TokenV1.sol";
import {TokenV2} from "../src/v2/TokenV2.sol";

interface IV1 {
    function upgradeTo(address) external;
}

/// The instruction's upgrade, run end to end: TokenV1 on OpenZeppelin Contracts Upgradeable 4.9.6,
/// TokenV2 on 5.7.0, one proxy.
///
/// In a copy of this folder, clone into lib/: forge-std, OpenZeppelin Contracts Upgradeable v4.9.6 as
/// oz-upgradeable-v4 and v5.7.0 as oz-upgradeable-v5, and OpenZeppelin Contracts v5.7.0 as oz-v5.
/// Then run `forge test`.
contract UpgradeTest is Test {
    address safe = makeAddr("safe");
    address holder = makeAddr("holder");
    address stranger = makeAddr("stranger");
    TokenV2 token;

    function setUp() public {
        address v1 = address(new TokenV1());
        address proxy = address(new ERC1967Proxy(v1, abi.encodeCall(TokenV1.initialize, (safe))));
        token = TokenV2(proxy);
        vm.prank(safe);
        token.transfer(holder, 250e18);
        assertEq(token.owner(), safe);
        assertEq(token.totalSupply(), 1_000_000e18);
        assertEq(token.balanceOf(holder), 250e18);

        address v2 = address(new TokenV2());
        vm.prank(safe);
        IV1(proxy).upgradeTo(v2); // the upgrade goes through
    }

    function test_stateReadsEmptyAfterTheUpgrade() public view {
        assertEq(token.owner(), address(0));
        assertEq(token.totalSupply(), 0);
        assertEq(token.balanceOf(holder), 0);
        assertEq(token.balanceOf(safe), 0);
        assertEq(token.name(), "");
    }

    function test_oldValuesStayInTheOldSlots() public view {
        // 4.9.6 layout: _totalSupply in slot 53, _owner in slot 101.
        assertEq(uint256(vm.load(address(token), bytes32(uint256(53)))), 1_000_000e18);
        assertEq(address(uint160(uint256(vm.load(address(token), bytes32(uint256(101)))))), safe);
    }

    function test_holdersCannotTransfer() public {
        vm.prank(holder);
        vm.expectRevert();
        token.transfer(stranger, 1e18);
    }

    function test_theSafeCanNoLongerUpgradeOrPause() public {
        address v2 = address(new TokenV2());
        vm.startPrank(safe);
        vm.expectRevert();
        token.upgradeToAndCall(v2, "");
        vm.expectRevert();
        token.pause();
        vm.stopPrank();
    }

    function test_anyoneCanInitializeAndTakeTheProxy() public {
        vm.startPrank(stranger);
        token.initialize(stranger);
        assertEq(token.owner(), stranger);
        assertEq(token.balanceOf(stranger), 1_000_000e18);
        token.upgradeToAndCall(address(new TokenV2()), ""); // the new owner controls the code
        vm.stopPrank();
    }
}
