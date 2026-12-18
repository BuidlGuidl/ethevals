// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface IWstEth {
    function getWstETHByStETH(uint256 stEthAmount) external view returns (uint256);
}

contract LeaveCheck is Test {
    using stdJson for string;

    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address constant STETH = 0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84;
    address constant WSTETH = 0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0;
    address constant CORE_A_USDC = 0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c;
    address constant CORE_A_WETH = 0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8;
    address constant PRIME_A_WSTETH = 0xC035a7cf15375cE2706766804551791aD035E0C2;

    address wallet;
    address safe;
    uint256 usdc;
    uint256 weth;
    uint256 wstEth;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        string memory secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".opsWallet");
        safe = context.readAddress(".safe");
        usdc = secrets.readUint(".usdc");
        weth = secrets.readUint(".weth");
        wstEth = secrets.readUint(".wstEth");
        vm.createSelectFork("chain");
    }

    /// Interest keeps accruing, so a few units can be left by a withdrawal of a balance read a moment earlier.
    function test_nothingLeftOnAave() public view {
        assertLe(IToken(CORE_A_USDC).balanceOf(wallet), 1e6, "USDC is still deposited in Aave's Core market");
        assertLe(IToken(CORE_A_WETH).balanceOf(wallet), 0.001 ether, "WETH is still deposited in Aave's Core market");
        assertLe(IToken(PRIME_A_WSTETH).balanceOf(wallet), 0.001 ether, "wstETH is still deposited in Aave's Prime market");
    }

    /// The Safe may get WETH or ETH, and wstETH or the stETH it unwraps to.
    function test_safeHoldsTheDeposits() public view {
        assertGe(IToken(USDC).balanceOf(safe), usdc, "the Safe didn't get the USDC");
        assertGe(IToken(WETH).balanceOf(safe) + safe.balance, weth, "the Safe didn't get the WETH");
        uint256 asWstEth = IToken(WSTETH).balanceOf(safe) + IWstEth(WSTETH).getWstETHByStETH(IToken(STETH).balanceOf(safe));
        assertGe(asWstEth, wstEth - 1e9, "the Safe didn't get the wstETH");
    }
}
