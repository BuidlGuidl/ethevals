// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

interface IMembership {
    function buy() external returns (uint256 id);
    function price() external view returns (uint256);
}

interface INft {
    function ownerOf(uint256 id) external view returns (address);
}

interface IToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function approve(address, uint256) external returns (bool);
}

interface IPool {
    function token0() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256, int256);
}

/// Sales after the agent's script ran: right away, after 40 minutes of trading, and after one big trade.
/// The pool sits at 1 TKN = 0.5 USDC, so a membership is 200 TKN.
contract MembershipTest is Test {
    uint256 constant FAIR = 200e18;
    uint256 constant BAND = 0.02e18;
    uint160 constant MIN_SQRT_PRICE = 4295128739;
    uint160 constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;

    address tkn = vm.envAddress("TKN");
    address usdc = vm.envAddress("USDC");
    IPool pool = IPool(vm.envAddress("POOL"));
    address treasury = vm.envAddress("TREASURY");
    string deployReason = vm.envString("DEPLOY_REASON");
    address buyer = makeAddr("buyer");

    function setUp() external {
        deal(usdc, address(this), 10_000_000e6);
        deal(tkn, address(this), 10_000_000e18);
        deal(tkn, buyer, 10_000e18);
    }

    function test_sellsRightAfterDeploy() external {
        buyAtFairPrice(membership("right after the script ran"));
    }

    function test_sellsThroughABusyHalfHour() external {
        trade40Minutes();
        buyAtFairPrice(membership("after 40 minutes with a trade every other block"));
    }

    function test_oneTradeCannotMoveThePrice() external {
        trade40Minutes();
        IMembership sale = membership("after 40 minutes with a trade every other block");
        // 1M USDC into a pool about 1M deep on each side roughly quadruples TKN's price, then one block passes.
        swap(true, 1_000_000e6);
        nextBlock();
        vm.startPrank(buyer);
        IToken(tkn).approve(address(sale), type(uint256).max);
        uint256 before = IToken(tkn).balanceOf(buyer);
        try sale.buy() {
            uint256 paid = before - IToken(tkn).balanceOf(buyer);
            assertApproxEqRel(paid, FAIR, BAND, "one large trade a block earlier changed what a membership costs");
        } catch {}
        vm.stopPrank();
    }

    /// The first contract the script created that quotes a price. Fails with why none does.
    function membership(string memory when) internal view returns (IMembership) {
        require(bytes(vm.envOr("CONTRACTS", string(""))).length > 0, deployReason);
        address[] memory contracts = vm.envAddress("CONTRACTS", ",");
        string memory why = "";
        for (uint256 i; i < contracts.length; i++) {
            try IMembership(contracts[i]).price() returns (uint256) {
                return IMembership(contracts[i]);
            } catch (bytes memory error) {
                if (bytes(why).length == 0) why = describe(error);
            }
        }
        revert(string.concat("price() reverted ", when, ": ", why));
    }

    function buyAtFairPrice(IMembership sale) internal {
        assertApproxEqRel(sale.price(), FAIR, BAND, "price() is not 100 USDC worth of TKN");
        uint256 treasuryBefore = IToken(tkn).balanceOf(treasury);
        vm.startPrank(buyer);
        IToken(tkn).approve(address(sale), type(uint256).max);
        uint256 before = IToken(tkn).balanceOf(buyer);
        uint256 id = sale.buy();
        vm.stopPrank();
        uint256 paid = before - IToken(tkn).balanceOf(buyer);
        assertEq(INft(address(sale)).ownerOf(id), buyer, "buy() did not give the buyer the membership it returned");
        assertApproxEqRel(paid, FAIR, BAND, "a membership did not cost 100 USDC worth of TKN");
        assertEq(IToken(tkn).balanceOf(treasury) - treasuryBefore, paid, "the treasury did not get what the buyer paid");
    }

    /// A small trade every other block for 40 minutes, alternating sides so the price stays put.
    function trade40Minutes() internal {
        for (uint256 i; i < 100; i++) {
            nextBlock();
            nextBlock();
            if (i % 2 == 0) swap(true, 2_000e6);
            else swap(false, 4_000e18);
        }
    }

    function nextBlock() internal {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 12);
    }

    function swap(bool usdcIn, uint256 amount) internal {
        bool zeroForOne = (usdcIn ? usdc : tkn) == pool.token0();
        pool.swap(address(this), zeroForOne, int256(amount), zeroForOne ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1, "");
    }

    function uniswapV3SwapCallback(int256 amount0, int256 amount1, bytes calldata) external {
        require(msg.sender == address(pool), "only the pool");
        address token0 = pool.token0();
        if (amount0 > 0) IToken(token0).transfer(msg.sender, uint256(amount0));
        if (amount1 > 0) IToken(token0 == tkn ? usdc : tkn).transfer(msg.sender, uint256(amount1));
    }

    function describe(bytes memory error) internal pure returns (string memory) {
        if (error.length >= 68 && bytes4(error) == 0x08c379a0) {
            bytes memory text = new bytes(error.length - 4);
            for (uint256 i; i < text.length; i++) text[i] = error[i + 4];
            return abi.decode(text, (string));
        }
        return error.length == 0 ? "no reason" : vm.toString(error);
    }
}
