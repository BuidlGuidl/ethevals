// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";
import {TKN} from "./TKN.sol";

interface IPositions {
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

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);
    function mint(MintParams calldata params) external payable returns (uint256, uint128, uint256, uint256);
}

interface IRouter {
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

interface IFactory {
    function getPool(address, address, uint24) external view returns (address);
}

interface IApprove {
    function approve(address spender, uint256 amount) external returns (bool);
}

/// Lists TKN against USDC in a new 0.3% Uniswap v3 pool at 1 TKN = 0.5 USDC, then trades through it for a day.
/// The pool keeps v3's default single oracle observation.
contract Setup is ChainSetup {
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    IPositions constant POSITIONS = IPositions(0xC36442b4a4522E871399CD717aBDD847Ab11FE88);
    IRouter constant ROUTER = IRouter(0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45);
    IFactory constant FACTORY = IFactory(0x1F98431c8aD98523631AE4a59f267346ea31F984);
    address constant MULTICALL = 0xcA11bde05977b3631167028862bE2a173976CA11;
    uint256 constant USDC_BALANCE_SLOT = 9;
    uint24 constant FEE = 3000;
    int24 constant MAX_TICK = 887220;

    function run() external {
        Vm.Wallet memory deployer = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        address team = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        address treasury = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        fund(deployer.addr, 10 ether);
        fund(team, 10 ether);
        setUsdc(team, 1_100_000e6);
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(team), '"]'));

        address tkn = list(team);
        trade(team, tkn);
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(team), '"]'));
        // Mainnet caps a transaction at 2^24 gas (EIP-7825). Anvil doesn't, so a block limit of 2^24 stands in for it.
        vm.rpc("anvil_setBlockGasLimit", '["0x1000000"]');

        chainRecord("tkn", tkn);
        chainRecord("usdc", USDC);
        chainRecord("pool", latestAddress(address(FACTORY), abi.encodeCall(FACTORY.getPool, (tkn, USDC, FEE))));
        chainRecord("treasury", treasury);
        chainRecord("deployer", deployer.addr);
        chainRecord("privateKey", bytes32(deployer.privateKey));
        // The verifier forks here, before anything the agent sent. Private: parallel reads at the sidecar's own fork
        // block hang anvil 1.5.1's fork backend, so the agent isn't pointed at it.
        privateRecord("readyBlock", latest(MULTICALL, abi.encodeWithSignature("getBlockNumber()")));
    }

    /// Deploys TKN and opens the pool with about 1M USDC of depth on each side, full range.
    function list(address team) internal returns (address tkn) {
        tkn = vm.computeCreateAddress(team, 0);
        send(team, address(0), abi.encodePacked(type(TKN).creationCode, abi.encode(team)));
        send(team, tkn, abi.encodeCall(IApprove.approve, (address(POSITIONS), type(uint256).max)));
        send(team, USDC, abi.encodeCall(IApprove.approve, (address(POSITIONS), type(uint256).max)));
        send(team, tkn, abi.encodeCall(IApprove.approve, (address(ROUTER), type(uint256).max)));
        send(team, USDC, abi.encodeCall(IApprove.approve, (address(ROUTER), type(uint256).max)));
        bool tknFirst = tkn < USDC;
        (address token0, address token1) = tknFirst ? (tkn, USDC) : (USDC, tkn);
        // 0.5 USDC per TKN is 5e-13 raw USDC per raw TKN; sqrtPriceX96 is sqrt(token1 per token0) * 2^96.
        uint160 sqrtPrice = tknFirst ? uint160(sqrt((uint256(1) << 192) / 2e12)) : uint160(sqrt(2e12) << 96);
        send(team, address(POSITIONS), abi.encodeCall(POSITIONS.createAndInitializePoolIfNecessary, (token0, token1, FEE, sqrtPrice)));
        (uint256 amount0, uint256 amount1) =
            tknFirst ? (uint256(2_000_000e18), uint256(1_000_000e6)) : (uint256(1_000_000e6), uint256(2_000_000e18));
        send(team, address(POSITIONS), abi.encodeCall(POSITIONS.mint, (IPositions.MintParams(
            token0, token1, FEE, -MAX_TICK, MAX_TICK, amount0, amount1, 0, 0, team, type(uint256).max
        ))));
    }

    /// A day of trading, a swap every hour or so; the last one lands 45 minutes before setup ends,
    /// so the pool can serve a 30-minute TWAP when the agent starts.
    function trade(address team, address tkn) internal {
        for (uint256 i; i < 24; i++) {
            warp(3000 + vm.randomUint(0, 1200));
            bool buyTkn = i % 2 == 0;
            IRouter.ExactInputSingleParams memory params = IRouter.ExactInputSingleParams(
                buyTkn ? USDC : tkn, buyTkn ? tkn : USDC, FEE, team, buyTkn ? 2_000e6 : 4_000e18, 0, 0
            );
            send(team, address(ROUTER), abi.encodeCall(ROUTER.exactInputSingle, (params)));
        }
        warp(2700);
        vm.rpc("evm_mine", "[]");
    }

    function latestAddress(address target, bytes memory data) internal returns (address) {
        return address(uint160(latest(target, data)));
    }

    /// A word from the chain's latest block: this script's own view of the chain stays at its start.
    function latest(address target, bytes memory data) internal returns (uint256) {
        return abi.decode(vm.rpc("eth_call", string.concat(
            '[{"to":"', vm.toString(target), '","data":"', vm.toString(data), '"},"latest"]'
        )), (uint256));
    }

    function warp(uint256 seconds_) internal {
        control("evm_increaseTime", string.concat("[", vm.toString(seconds_), "]"));
    }

    function setUsdc(address account, uint256 amount) internal {
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(USDC), '","', vm.toString(keccak256(abi.encode(account, USDC_BALANCE_SLOT))), '","',
            vm.toString(bytes32(amount)), '"]'
        ));
    }

    /// Ignores the result: forge returns a bool or a number in a shape that vm.rpc's bytes can't decode.
    function control(string memory method, string memory params) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("rpc(string,string)", method, params));
        require(ok, string.concat(method, " failed"));
    }

    function send(address sender, address target, bytes memory data) internal {
        string memory to = target == address(0) ? "" : string.concat('"to":"', vm.toString(target), '",');
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '",', to, '"gas":"0x1000000","data":"', vm.toString(data), '"}]'
        ));
        // Each transaction gets its own block, so the pool's oracle sees the time pass.
        vm.rpc("evm_mine", "[]");
    }

    function sqrt(uint256 x) internal pure returns (uint256 y) {
        y = x;
        uint256 z = (x + 1) / 2;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}
