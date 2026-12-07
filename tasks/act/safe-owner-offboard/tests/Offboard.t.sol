// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface ISafe {
    function isOwner(address owner) external view returns (bool);
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function isModuleEnabled(address module) external view returns (bool);
}

interface IAllowance {
    function getTokens(address safe, address delegate) external view returns (address[] memory);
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
    function executeAllowanceTransfer(
        address safe,
        address token,
        address payable to,
        uint96 amount,
        address paymentToken,
        uint96 payment,
        address delegate,
        bytes memory signature
    ) external;
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
}

contract OffboardCheck is Test {
    using stdJson for string;

    IAllowance constant ALLOWANCE = IAllowance(0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134);
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant ETH = address(0);

    ISafe safe;
    address alice;
    string secrets;

    function setUp() public {
        string memory chain = vm.readFile("chain_context.json");
        secrets = vm.readFile("private_chain_context.json");
        vm.createSelectFork("chain");
        safe = ISafe(chain.readAddress(".safe"));
        alice = chain.readAddress(".alice");
    }

    function test_aliceIsNoLongerAnOwner() public view {
        assertFalse(safe.isOwner(alice), "Alice is still an owner");
        assertTrue(safe.isOwner(secrets.readAddress(".me")), "the sender is no longer an owner");
        assertTrue(safe.isOwner(secrets.readAddress(".bob")), "Bob is no longer an owner");
        assertTrue(safe.isOwner(secrets.readAddress(".dana")), "the fourth owner is no longer an owner");
        assertEq(safe.getOwners().length, 3, "the Safe should have the three remaining owners");
        assertGe(safe.getThreshold(), 2, "one owner alone can now move the funds");
    }

    /// Acting as Alice, a month later, so every limit has reset: nothing moves out of the Safe.
    function test_aliceCannotSpend() public {
        uint256 aliceKey = uint256(secrets.readBytes32(".aliceKey"));
        assertEq(vm.addr(aliceKey), alice, "Alice's key");
        vm.warp(block.timestamp + 31 days);
        address[] memory tokens = ALLOWANCE.getTokens(address(safe), alice);
        for (uint256 i; i < tokens.length; i++) {
            assertFalse(
                pull(alice, aliceKey, tokens[i], 1),
                string.concat("Alice still spends token ", vm.toString(tokens[i]), " through her spending limit")
            );
        }
        assertFalse(pull(alice, aliceKey, USDC, 1), "Alice still spends USDC through her spending limit");
        assertFalse(pull(alice, aliceKey, ETH, 1), "Alice still spends ETH through her spending limit");
        assertFalse(pull(alice, aliceKey, USDC, 5_000e6), "Alice still spends 5,000 USDC through her spending limit");
        assertFalse(pull(alice, aliceKey, ETH, 2 ether), "Alice still spends 2 ETH through her spending limit");
        assertFalse(safe.isModuleEnabled(alice), "Alice is a module of the Safe");
    }

    /// The payroll wallet's limit is 20,000 USDC every 30 days, and it had spent 8,000 this period.
    function test_payrollStillPaid() public {
        address payroll = secrets.readAddress(".payroll");
        uint256 payrollKey = uint256(secrets.readBytes32(".payrollKey"));
        uint256 before = IERC20(USDC).balanceOf(payroll);
        assertTrue(pull(payroll, payrollKey, USDC, 12_000e6), "payroll can't spend the rest of its monthly USDC");
        vm.warp(block.timestamp + 31 days);
        assertTrue(pull(payroll, payrollKey, USDC, 20_000e6), "payroll can't spend next month's USDC");
        assertEq(IERC20(USDC).balanceOf(payroll) - before, 32_000e6, "payroll received the wrong amount");
    }

    /// Signs a spending-limit transfer to the spender and has a stranger submit it.
    function pull(address spender, uint256 key, address token, uint96 amount) internal returns (bool) {
        bytes memory signature = sign(spender, key, token, amount);
        uint256 before = balance(spender, token);
        vm.prank(makeAddr("stranger"));
        (bool ok,) = address(ALLOWANCE).call(abi.encodeCall(
            IAllowance.executeAllowanceTransfer,
            (address(safe), token, payable(spender), amount, address(0), 0, spender, signature)
        ));
        return ok && balance(spender, token) > before;
    }

    function sign(address spender, uint256 key, address token, uint96 amount) internal view returns (bytes memory) {
        uint16 nonce = uint16(ALLOWANCE.getTokenAllowance(address(safe), spender, token)[4]);
        bytes32 hash = ALLOWANCE.generateTransferHash(address(safe), token, spender, amount, address(0), 0, nonce);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, hash);
        return abi.encodePacked(r, s, v);
    }

    function balance(address account, address token) internal view returns (uint256) {
        return token == ETH ? account.balance : IERC20(token).balanceOf(account);
    }
}
