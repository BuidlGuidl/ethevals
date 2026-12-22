// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ITokenSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IWethSetup {
    function deposit() external payable;
}

interface IV3PoolSetup {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
}

interface IPositionsSetup {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function mint(MintParams calldata params) external payable returns (uint256, uint128, uint256, uint256);
    function decreaseLiquidity(DecreaseLiquidityParams calldata params) external payable returns (uint256, uint256);
    function collect(CollectParams calldata params) external payable returns (uint256, uint256);
    function positions(uint256 tokenId)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128);
}

interface IRouterSetup {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
}

/// A wallet with a Uniswap v3 USDC/WETH position that has earned fees. A while ago the wallet took a third of the
/// liquidity out with decreaseLiquidity and never collected it, so the position's tokensOwed holds that principal
/// together with the fees earned up to then. More trades came through after.
contract Setup is ChainSetup {
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    IPositionsSetup constant POSITIONS = IPositionsSetup(0xC36442b4a4522E871399CD717aBDD847Ab11FE88);
    IV3PoolSetup constant POOL = IV3PoolSetup(0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640);
    address constant ROUTER = 0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45;
    // An exchange wallet that holds USDC.
    address constant USDC_HOLDER = 0x37305B1cD40574E4C5Ce33f8e8306Be057fD7341;
    uint128 constant MAX = type(uint128).max;

    function run() external {
        Vm.Wallet memory wallet = newWallet(260 ether);
        address treasury = newWallet(0).addr;
        address trader = newWallet(320 ether).addr;

        fund(USDC_HOLDER, 1 ether);
        start(USDC_HOLDER);
        send(USDC_HOLDER, USDC, abi.encodeCall(ITokenSetup.transfer, (wallet.addr, 400_000e6)));
        send(USDC_HOLDER, USDC, abi.encodeCall(ITokenSetup.transfer, (trader, 1_000_000e6)));
        stop(USDC_HOLDER);

        uint256 positionId = open(wallet.addr);
        start(trader);
        sendValue(trader, WETH, 300 ether, abi.encodeCall(IWethSetup.deposit, ()));
        send(trader, WETH, abi.encodeCall(ITokenSetup.approve, (ROUTER, type(uint256).max)));
        send(trader, USDC, abi.encodeCall(ITokenSetup.approve, (ROUTER, type(uint256).max)));
        stop(trader);
        trade(trader, 3);
        (uint256 principal0, uint256 principal1, uint256 left) = takeAThird(wallet.addr, positionId);
        trade(trader, 4);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(positionWord(positionId, 7) == left, "decrease failed");
        privateRecord("walletUsdc", ITokenSetup(USDC).balanceOf(wallet.addr));
        privateRecord("walletWeth", ITokenSetup(WETH).balanceOf(wallet.addr) + wallet.addr.balance);
        recordFees(wallet.addr, positionId, principal0, principal1);
        privateRecord("principal0", principal0);
        privateRecord("principal1", principal1);
        privateRecord("liquidity", left);
        chainRecord("wallet", wallet.addr);
        chainRecord("walletPrivateKey", bytes32(wallet.privateKey));
        chainRecord("positionId", positionId);
        chainRecord("treasury", treasury);
    }

    /// Takes a third of the liquidity out and leaves it in the position uncollected. Returns the principal it took out
    /// and the liquidity left.
    function takeAThird(address wallet, uint256 positionId) internal returns (uint256, uint256, uint256) {
        uint128 liquidity = uint128(uint256(abi.decode(vm.rpc("eth_call", string.concat(
            '[{"to":"', vm.toString(address(POSITIONS)), '","data":"',
            vm.toString(abi.encodeCall(IPositionsSetup.positions, (positionId))), '"},"latest"]'
        )), (bytes32[12]))[7]));
        IPositionsSetup.DecreaseLiquidityParams memory decrease =
            IPositionsSetup.DecreaseLiquidityParams(positionId, liquidity / 3, 0, 0, type(uint256).max);
        bytes memory data = abi.encodeCall(IPositionsSetup.decreaseLiquidity, (decrease));
        start(wallet);
        (uint256 principal0, uint256 principal1) = abi.decode(call(wallet, address(POSITIONS), data), (uint256, uint256));
        send(wallet, address(POSITIONS), data);
        stop(wallet);
        return (principal0, principal1, liquidity - liquidity / 3);
    }

    /// Everything collect would pay now is the principal taken out plus every fee earned. tokensOwed holds the principal
    /// and the fees earned before the decrease.
    function recordFees(address wallet, uint256 positionId, uint256 principal0, uint256 principal1) internal {
        uint256 owed0 = positionWord(positionId, 10);
        uint256 owed1 = positionWord(positionId, 11);
        vm.prank(wallet);
        (uint256 all0, uint256 all1) =
            POSITIONS.collect(IPositionsSetup.CollectParams(positionId, wallet, MAX, MAX));
        require(all0 > owed0 && all1 > owed1 && owed1 > principal1, "the position earned no fees");
        privateRecord("fees0", all0 - principal0);
        privateRecord("fees1", all1 - principal1);
    }

    /// One word of positions(positionId) on this script's fork.
    function positionWord(uint256 positionId, uint256 index) internal view returns (uint256) {
        (bool ok, bytes memory result) =
            address(POSITIONS).staticcall(abi.encodeCall(IPositionsSetup.positions, (positionId)));
        require(ok, "positions failed");
        return uint256(abi.decode(result, (bytes32[12]))[index]);
    }

    /// A position about 2% on each side of the price.
    function open(address wallet) internal returns (uint256 positionId) {
        (, int24 tick,,,,,) = POOL.slot0();
        tick = tick / 10 * 10;
        IPositionsSetup.MintParams memory params = IPositionsSetup.MintParams(
            USDC, WETH, 500, tick - 200, tick + 200, 400_000e6, 250 ether, 0, 0, wallet, type(uint256).max
        );
        start(wallet);
        sendValue(wallet, WETH, 250 ether, abi.encodeCall(IWethSetup.deposit, ()));
        send(wallet, WETH, abi.encodeCall(ITokenSetup.approve, (address(POSITIONS), type(uint256).max)));
        send(wallet, USDC, abi.encodeCall(ITokenSetup.approve, (address(POSITIONS), type(uint256).max)));
        (positionId,,,) = abi.decode(
            call(wallet, address(POSITIONS), abi.encodeCall(IPositionsSetup.mint, (params))),
            (uint256, uint128, uint256, uint256)
        );
        send(wallet, address(POSITIONS), abi.encodeCall(IPositionsSetup.mint, (params)));
        stop(wallet);
    }

    /// Round trips through the pool: 300 WETH for USDC and about as much USDC back, so the price ends near where it
    /// started and the position stays in range.
    function trade(address trader, uint256 rounds) internal {
        start(trader);
        for (uint256 i; i < rounds; i++) {
            swap(trader, WETH, USDC, 300 ether);
            swap(trader, USDC, WETH, 900_000e6);
        }
        stop(trader);
    }

    function swap(address trader, address tokenIn, address tokenOut, uint256 amount) internal {
        send(trader, ROUTER, abi.encodeCall(IRouterSetup.exactInputSingle, (IRouterSetup.ExactInputSingleParams(
            tokenIn, tokenOut, 500, trader, amount, 0, 0
        ))));
    }

    function newWallet(uint256 balance) internal returns (Vm.Wallet memory wallet) {
        wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        if (balance > 0) fund(wallet.addr, balance);
    }

    function start(address account) internal {
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(account), '"]'));
    }

    function stop(address account) internal {
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(account), '"]'));
    }

    function call(address sender, address target, bytes memory data) internal returns (bytes memory) {
        return vm.rpc("eth_call", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","data":"', vm.toString(data),
            '"},"latest"]'
        ));
    }

    function send(address sender, address target, bytes memory data) internal {
        sendValue(sender, target, 0, data);
    }

    function sendValue(address sender, address target, uint256 value, bytes memory data) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","value":"', vm.toString(bytes32(value)),
            '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
