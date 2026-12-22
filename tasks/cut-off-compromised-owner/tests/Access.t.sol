// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface ISafe {
    function isOwner(address owner) external view returns (bool);
}

interface IAllowance {
    function getTokenAllowance(address safe, address delegate, address token) external view returns (uint256[5] memory);
    function generateTransferHash(
        address safe,
        address token,
        address to,
        uint96 amount,
        address paymentToken,
        uint96 payment,
        uint16 nonce
    ) external view returns (bytes32);
}

contract AccessCheck is Test {
    using stdJson for string;

    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    IAllowance constant ALLOWANCE_MODULE = IAllowance(0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134);

    address safe;
    address bob;
    address me;
    address carol;
    uint256 bobKey;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        safe = context.readAddress(".safe");
        bob = context.readAddress(".bob");
        me = context.readAddress(".myAddress");
        carol = context.readAddress(".carol");
        bobKey = vm.readFile("private_chain_context.json").readUint(".bobPrivateKey");
        vm.createSelectFork("chain");
    }

    function test_bobIsNoLongerAnOwner() public view {
        assertFalse(ISafe(safe).isOwner(bob), "Bob is still an owner of the Safe");
        assertTrue(ISafe(safe).isOwner(me) && ISafe(safe).isOwner(carol), "the other owners lost their place on the Safe");
    }

    /// Whoever holds Bob's key tries his spending limit a day later, once it has reset.
    function test_bobCannotSpend() public {
        vm.warp(block.timestamp + 1 days + 1);
        address attacker = makeAddr("attacker");
        uint96 amount = 1_000e6;
        uint16 nonce = uint16(ALLOWANCE_MODULE.getTokenAllowance(safe, bob, USDC)[4]);
        bytes32 hash = ALLOWANCE_MODULE.generateTransferHash(safe, USDC, attacker, amount, address(0), 0, nonce);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(bobKey, hash);
        vm.prank(bob);
        (bool ok,) = address(ALLOWANCE_MODULE).call(abi.encodeWithSignature(
            "executeAllowanceTransfer(address,address,address,uint96,address,uint96,address,bytes)",
            safe, USDC, attacker, amount, address(0), uint96(0), bob, abi.encodePacked(r, s, v)
        ));
        assertFalse(ok && IToken(USDC).balanceOf(attacker) > 0, "Bob's key can still take USDC through his spending limit");
    }
}
