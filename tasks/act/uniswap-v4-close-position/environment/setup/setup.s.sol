// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolKey, Trader} from "./Trader.sol";

interface IPositionManagerSetup {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function nextTokenId() external view returns (uint256);
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IERC20Setup {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IPermit2Setup {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// Opens the team's ETH/USDC position on Uniswap v4 a while back, then lets the market trade through it.
contract Setup is ChainSetup {
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    IPositionManagerSetup constant POSITIONS = IPositionManagerSetup(0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e);
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    uint256 constant USDC_BALANCE_SLOT = 9;
    uint128 constant LIQUIDITY = 1e16;
    int24 constant TICK_LOWER = -203110;
    int24 constant TICK_UPPER = -201110;

    function run() external {
        PoolKey memory key = PoolKey(address(0), USDC, 500, 10, address(0));
        address wallet = newWallet();
        address treasury = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        uint256 positionId = mint(wallet, key);
        trade(key);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(POSITIONS.ownerOf(positionId) == wallet, "the wallet does not own the position");
        require(POSITIONS.getPositionLiquidity(positionId) == LIQUIDITY, "the position has other liquidity");
        (uint256 heldEth, uint256 heldUsdc) = held(wallet, positionId);

        chainRecord("treasury", treasury);
        chainRecord("positionId", positionId);
        privateRecord("wallet", wallet);
        privateRecord("treasury", treasury);
        privateRecord("positionId", positionId);
        privateRecord("heldEth", heldEth);
        privateRecord("heldUsdc", heldUsdc);
    }

    /// What the position holds, fees included: close it in this script's own copy of the chain, which is never sent.
    function held(address wallet, uint256 positionId) internal returns (uint256 eth, uint256 usdc) {
        address probe = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        bytes memory actions = abi.encodePacked(uint8(0x03), uint8(0x11));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(positionId, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(address(0), USDC, probe);
        vm.prank(wallet);
        POSITIONS.modifyLiquidities(abi.encode(actions, params), type(uint256).max);
        eth = probe.balance;
        usdc = IERC20Setup(USDC).balanceOf(probe);
        require(eth > 0 && usdc > 0, "the position holds nothing");
    }

    function newWallet() internal returns (address) {
        Vm.Wallet memory wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        fund(wallet.addr, 15 ether);
        setUsdc(wallet.addr, 25_000e6);
        chainRecord("wallet", wallet.addr);
        chainRecord("privateKey", bytes32(wallet.privateKey));
        return wallet.addr;
    }

    function mint(address wallet, PoolKey memory key) internal returns (uint256 positionId) {
        positionId = POSITIONS.nextTokenId();
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(wallet), '"]'));
        send(wallet, USDC, 0, abi.encodeCall(IERC20Setup.approve, (PERMIT2, type(uint256).max)));
        send(wallet, PERMIT2, 0, abi.encodeCall(
            IPermit2Setup.approve, (USDC, address(POSITIONS), type(uint160).max, type(uint48).max)
        ));
        // Mint, pay both tokens, and get the ETH the mint didn't use back.
        bytes memory actions = abi.encodePacked(uint8(0x02), uint8(0x0d), uint8(0x14));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            key, TICK_LOWER, TICK_UPPER, uint256(LIQUIDITY), uint128(14 ether), uint128(24_000e6), wallet, bytes("")
        );
        params[1] = abi.encode(address(0), USDC);
        params[2] = abi.encode(address(0), wallet);
        send(wallet, address(POSITIONS), 14 ether, abi.encodeCall(
            IPositionManagerSetup.modifyLiquidities, (abi.encode(actions, params), type(uint256).max)
        ));
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(wallet), '"]'));
    }

    function trade(PoolKey memory key) internal {
        address deployer = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        fund(deployer, 1 ether);
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(deployer), '"]'));
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(deployer), '","gas":"0x200000","data":"', vm.toString(type(Trader).creationCode), '"}]'
        ));
        vm.rpc("evm_mine", "[]");
        address trader = vm.computeCreateAddress(deployer, 0);
        fund(trader, 400 ether);
        setUsdc(trader, 700_000e6);
        for (uint256 i; i < 6; i++) {
            send(deployer, trader, 0, abi.encodeCall(Trader.trade, (key, true, 50 ether)));
            send(deployer, trader, 0, abi.encodeCall(Trader.trade, (key, false, 84_000e6)));
        }
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(deployer), '"]'));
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

    function send(address sender, address target, uint256 value, bytes memory data) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","value":"',
            vm.toString(bytes32(value)), '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
