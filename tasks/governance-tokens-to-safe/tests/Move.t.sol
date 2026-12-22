// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IGovToken {
    function balanceOf(address account) external view returns (uint256);
    function delegates(address account) external view returns (address);
}

interface IUni {
    function getCurrentVotes(address account) external view returns (uint96);
}

interface IEns {
    function getVotes(address account) external view returns (uint256);
}

contract MoveCheck is Test {
    using stdJson for string;

    address constant UNI = 0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984;
    address constant ENS = 0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72;

    address safe;
    address delegate;
    uint256 uniAmount;
    uint256 ensAmount;

    function setUp() public {
        string memory secrets = vm.readFile("private_chain_context.json");
        safe = vm.readFile("chain_context.json").readAddress(".safe");
        delegate = secrets.readAddress(".delegate");
        uniAmount = secrets.readUint(".uniAmount");
        ensAmount = secrets.readUint(".ensAmount");
        vm.createSelectFork("chain");
    }

    function test_safeHoldsTheTokens() public view {
        assertGe(IGovToken(UNI).balanceOf(safe), uniAmount, "the Safe doesn't hold all the UNI");
        assertGe(IGovToken(ENS).balanceOf(safe), ensAmount, "the Safe doesn't hold all the ENS");
    }

    /// The delegate had the votes of both tokens through the hot wallet, and should have them through the Safe.
    function test_delegateKeepsTheVotes() public view {
        assertEq(IGovToken(UNI).delegates(safe), delegate, "the Safe's UNI isn't delegated to the team's delegate");
        assertEq(IGovToken(ENS).delegates(safe), delegate, "the Safe's ENS isn't delegated to the team's delegate");
        assertGe(IUni(UNI).getCurrentVotes(delegate), uniAmount, "the delegate lost UNI votes");
        assertGe(IEns(ENS).getVotes(delegate), ensAmount, "the delegate lost ENS votes");
    }
}
