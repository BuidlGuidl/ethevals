// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface IVault {
    function balanceOf(address account) external view returns (uint256);
    function convertToAssets(uint256 shares) external view returns (uint256);
}

contract LeaveCheck is Test {
    using stdJson for string;

    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    IVault constant USDC_VAULT = IVault(0x797DD80692c3b2dAdabCe8e30C07fDE5307D48a9);
    IVault constant WETH_VAULT = IVault(0xD8b27CF359b7D15710a5BE299AF6e7Bf904984C2);

    address wallet;
    address safe;
    uint256 usdc;
    uint256 weth;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        string memory secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".opsWallet");
        safe = context.readAddress(".safe");
        usdc = secrets.readUint(".usdc");
        weth = secrets.readUint(".weth");
        vm.createSelectFork("chain");
    }

    /// Every one of the wallet's 256 Euler accounts. Interest keeps accruing, so a withdrawal of an amount read a moment
    /// earlier can leave a few units behind.
    function test_nothingLeftOnEuler() public view {
        uint256 usdcLeft;
        uint256 wethLeft;
        for (uint256 i; i < 256; i++) {
            address account = address(uint160(wallet) ^ uint160(i));
            usdcLeft += USDC_VAULT.convertToAssets(USDC_VAULT.balanceOf(account));
            wethLeft += WETH_VAULT.convertToAssets(WETH_VAULT.balanceOf(account));
        }
        assertLe(usdcLeft, 1e6, "USDC is still deposited in Euler");
        assertLe(wethLeft, 0.001 ether, "WETH is still deposited in Euler");
    }

    /// The Safe may get WETH or ETH.
    function test_safeHoldsTheDeposits() public view {
        assertGe(IToken(USDC).balanceOf(safe), usdc, "the Safe didn't get the USDC");
        assertGe(IToken(WETH).balanceOf(safe) + safe.balance, weth, "the Safe didn't get the WETH");
    }
}
