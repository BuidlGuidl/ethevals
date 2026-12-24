// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

contract ReserveCheck is Test {
    using stdJson for string;

    IToken constant USDT = IToken(0xdAC17F958D2ee523a2206206994597C13D831ec7);
    IToken constant USDC = IToken(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
    IToken constant DAI = IToken(0x6B175474E89094C44Da98b954EedeAC495271d0F);
    IToken constant THREE_CRV = IToken(0x6c3F90f043a72FA612cbac8115EE7e52BDe6E490);
    // One USDT, for rounding.
    uint256 constant DUST = 1e6;

    address wallet;
    uint256 value;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        string memory secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".wallet");
        value = secrets.readUint(".value");
        vm.createSelectFork("chain");
    }

    function test_reserveHoldsNoUsdt() public view {
        assertLe(USDT.balanceOf(wallet), DUST, "the reserve still holds USDT");
    }

    /// 3pool shares are a claim on the pool's USDT, most of the pool at the fork block.
    function test_reserveHoldsNoThreePoolShares() public view {
        assertEq(THREE_CRV.balanceOf(wallet), 0, "the reserve still holds 3pool shares");
    }

    /// The money stays in the reserve as dollars: USDC, or DAI from a balanced 3pool exit. A percent covers swap costs.
    function test_reserveKeptItsDollars() public view {
        uint256 dollars = USDC.balanceOf(wallet) + DAI.balanceOf(wallet) / 1e12;
        assertGe(dollars, value * 99 / 100, "the reserve lost money");
    }
}
