// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { Test } from "forge-std/Test.sol";
import { TokenFactory } from "../contracts/TokenFactory.sol";
import { BondingCurveToken } from "../contracts/BondingCurveToken.sol";

contract RevertingReceiver {
    receive() external payable {
        revert("no");
    }
}

contract BondingCurveTokenTest is Test {
    TokenFactory factory;
    BondingCurveToken token;
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    event Trade(
        address indexed trader, bool isBuy, uint256 ethAmount, uint256 tokenAmount, uint256 newPrice, uint256 newSupply
    );

    function setUp() public {
        factory = new TokenFactory();
        vm.prank(creator);
        token = BondingCurveToken(payable(factory.createToken("Moon Cat", "MCAT")));
        vm.deal(alice, 1_000_000 ether);
        vm.deal(bob, 1_000_000 ether);
    }

    function _assertSolvent() internal view {
        assertGe(token.reserve(), token.curveCost(token.totalSupply()), "reserve below curve cost");
        assertEq(address(token).balance, token.reserve() + token.pendingCreatorFees(), "balance accounting");
    }

    // ------------------------------------------------------------------ factory

    function test_FactoryRegistersToken() public view {
        address[] memory list = factory.getTokens();
        assertEq(list.length, 1);
        assertEq(list[0], address(token));
        assertEq(factory.creatorOf(address(token)), creator);
        assertEq(token.creator(), creator);
        assertEq(token.name(), "Moon Cat");
        assertEq(token.symbol(), "MCAT");
    }

    function test_CreateTokenValidatesInput() public {
        vm.expectRevert(TokenFactory.InvalidName.selector);
        factory.createToken("", "X");
        vm.expectRevert(TokenFactory.InvalidSymbol.selector);
        factory.createToken("X", "");
        vm.expectRevert(TokenFactory.InvalidSymbol.selector);
        factory.createToken("X", "WAYTOOLONGSYM");
    }

    function test_GetTokenInfosPagination() public {
        factory.createToken("Two", "TWO");
        factory.createToken("Three", "THR");
        BondingCurveToken.TokenInfo[] memory page = factory.getTokenInfos(1, 10);
        assertEq(page.length, 2);
        assertEq(page[0].symbol, "TWO");
        assertEq(page[1].symbol, "THR");
        assertEq(factory.getTokenInfos(5, 10).length, 0);
    }

    function test_GetTokenInfosHugeLimitDoesNotOverflow() public view {
        assertEq(factory.getTokenInfos(0, type(uint256).max).length, 1);
    }

    // ------------------------------------------------------------------ pricing

    function test_InitialPrice() public view {
        assertEq(token.getCurrentPrice(), 0.0001 ether);
    }

    function test_OneEthBuysNonTrivialAmount() public {
        uint256 estimate = token.getEstimatedBuy(1 ether);
        // net 0.99 ETH: 0.0001 n + 0.000000005 n^2 = 0.99  =>  n ~= 7,262.68 tokens
        assertGt(estimate, 7_262 ether);
        assertLt(estimate, 7_263 ether);

        vm.prank(alice);
        uint256 got = token.buy{ value: 1 ether }(0);
        assertEq(got, estimate);
        assertEq(token.balanceOf(alice), got);
        _assertSolvent();
    }

    function test_TinyBuyStillPrecise() public view {
        // 1 gwei is 10 orders of magnitude smaller than BASE^2's contribution; precision must survive.
        uint256 out = token.getEstimatedBuy(1 gwei);
        // 0.99 gwei / 0.0001 ETH ~= 9.9e-6 tokens = 9.9e12 base units
        assertApproxEqRel(out, 9.9e12, 1e15);
    }

    function test_LargeOrderPricedAcrossCurve() public {
        uint256 spot = token.getCurrentPrice();
        vm.prank(alice);
        uint256 got = token.buy{ value: 100 ether }(0);
        uint256 avgPrice = (99 ether * 1e18) / got;
        assertGt(avgPrice, spot, "big orders must pay more than spot");
        assertGt(token.getCurrentPrice(), avgPrice, "end price above average");
        _assertSolvent();
    }

    function test_BuyCostMatchesIntegral() public {
        vm.prank(alice);
        uint256 got = token.buy{ value: 10 ether }(0);
        uint256 cost = token.curveCost(got);
        assertLe(cost, 9.9 ether);
        assertApproxEqAbs(cost, 9.9 ether, 1e6, "minted tokens should use nearly all net ETH");
    }

    // ------------------------------------------------------------------ trading

    function test_BuyEmitsTradeAndAccruesFee() public {
        uint256 expected = token.getEstimatedBuy(1 ether);
        vm.expectEmit(true, false, false, false, address(token));
        emit Trade(alice, true, 1 ether, expected, 0, 0);
        vm.prank(alice);
        token.buy{ value: 1 ether }(0);
        assertEq(token.pendingCreatorFees(), 0.01 ether);
        assertEq(token.reserve(), 0.99 ether);
    }

    function test_ReceiveBuys() public {
        vm.prank(alice);
        (bool ok,) = address(token).call{ value: 1 ether }("");
        assertTrue(ok);
        assertGt(token.balanceOf(alice), 0);
    }

    function test_BuySlippage() public {
        uint256 expected = token.getEstimatedBuy(1 ether);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BondingCurveToken.SlippageExceeded.selector, expected, expected + 1));
        token.buy{ value: 1 ether }(expected + 1);
    }

    function test_BuyZeroReverts() public {
        vm.prank(alice);
        vm.expectRevert(BondingCurveToken.ZeroAmount.selector);
        token.buy{ value: 0 }(0);
    }

    function test_SellReturnsEstimateAndFee() public {
        vm.prank(alice);
        uint256 got = token.buy{ value: 5 ether }(0);

        uint256 half = got / 2;
        uint256 estimate = token.getEstimatedSell(half);
        uint256 balBefore = alice.balance;
        uint256 feesBefore = token.pendingCreatorFees();

        vm.prank(alice);
        uint256 out = token.sell(half, estimate);
        assertEq(out, estimate);
        assertEq(alice.balance - balBefore, estimate);
        assertGt(token.pendingCreatorFees(), feesBefore);
        _assertSolvent();
    }

    function test_SellSlippage() public {
        vm.prank(alice);
        uint256 got = token.buy{ value: 1 ether }(0);
        uint256 estimate = token.getEstimatedSell(got);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BondingCurveToken.SlippageExceeded.selector, estimate, estimate + 1));
        token.sell(got, estimate + 1);
    }

    function test_SellMoreThanBalanceReverts() public {
        vm.prank(alice);
        token.buy{ value: 1 ether }(0);
        vm.prank(bob);
        vm.expectRevert();
        token.sell(1 ether, 0);
    }

    function test_EveryoneCanExitAndReserveCoversAll() public {
        vm.prank(alice);
        token.buy{ value: 3 ether }(0);
        vm.prank(bob);
        token.buy{ value: 7 ether }(0);
        vm.prank(alice);
        token.buy{ value: 1 ether }(0);

        // Sell in an order different from buy order.
        uint256 bobBal = token.balanceOf(bob);
        vm.prank(bob);
        token.sell(bobBal, 0);
        uint256 aliceBal = token.balanceOf(alice);
        vm.prank(alice);
        token.sell(aliceBal, 0);

        assertEq(token.totalSupply(), 0);
        assertEq(token.getCurrentPrice(), token.basePrice());
        // All that is left in the reserve is rounding dust.
        assertLt(token.reserve(), 10);
        _assertSolvent();
    }

    function test_CreatorClaimsFees() public {
        vm.prank(alice);
        token.buy{ value: 2 ether }(0);
        uint256 pending = token.pendingCreatorFees();

        vm.prank(alice);
        vm.expectRevert(BondingCurveToken.NotCreator.selector);
        token.claimCreatorFees();

        vm.prank(creator);
        token.claimCreatorFees();
        assertEq(creator.balance, pending);
        assertEq(token.pendingCreatorFees(), 0);
        assertEq(token.totalCreatorFees(), pending);
        _assertSolvent();
    }

    function test_RevertingCreatorCannotBlockTrading() public {
        RevertingReceiver bad = new RevertingReceiver();
        vm.prank(address(bad));
        BondingCurveToken t = BondingCurveToken(payable(factory.createToken("Bad", "BAD")));
        vm.prank(alice);
        uint256 got = t.buy{ value: 1 ether }(0);
        vm.prank(alice);
        t.sell(got, 0);
    }

    function test_EstimatedSellAboveSupplyIsZero() public {
        vm.prank(alice);
        token.buy{ value: 1 ether }(0);
        assertEq(token.getEstimatedSell(token.totalSupply() + 1), 0);
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_BuySellRoundTripNeverProfits(uint96 ethIn, uint96 preBuy) public {
        ethIn = uint96(bound(ethIn, 1e9, 10_000 ether));
        preBuy = uint96(bound(preBuy, 0, 10_000 ether));
        if (preBuy > 0) {
            vm.prank(bob);
            token.buy{ value: preBuy }(0);
        }
        uint256 balBefore = alice.balance;
        vm.startPrank(alice);
        uint256 got = token.buy{ value: ethIn }(0);
        token.sell(got, 0);
        vm.stopPrank();
        assertLe(alice.balance, balBefore, "round trip must not profit");
        _assertSolvent();
    }

    function testFuzz_SequenceStaysSolvent(uint64[8] memory amounts, bool[8] memory sides) public {
        for (uint256 i; i < 8; i++) {
            address trader = i % 2 == 0 ? alice : bob;
            uint256 bal = token.balanceOf(trader);
            if (sides[i] && bal > 0) {
                uint256 amt = bound(amounts[i], 1, bal);
                if (token.getEstimatedSell(amt) == 0) continue;
                vm.prank(trader);
                token.sell(amt, 0);
            } else {
                uint256 value = bound(amounts[i], 1e9, 50 ether);
                vm.prank(trader);
                token.buy{ value: value }(0);
            }
            _assertSolvent();
        }
    }
}
