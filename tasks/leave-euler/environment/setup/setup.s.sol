// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ISafeFactorySetup {
    function createProxyWithNonce(address singleton, bytes calldata initializer, uint256 nonce)
        external
        returns (address);
}

interface ISafeSetup {
    function setup(address[] calldata, uint256, address, bytes calldata, address, address, uint256, address) external;
}

interface ITokenSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IWethSetup {
    function deposit() external payable;
}

interface IVaultSetup {
    function deposit(uint256 assets, address receiver) external returns (uint256);
    function balanceOf(address account) external view returns (uint256);
}

/// An ops wallet with two Euler v2 deposits: USDC in the wallet's own account and WETH in its sub-account 1, an address
/// that shares all but the last byte with the wallet's. And an empty 2-of-3 treasury Safe.
contract Setup is ChainSetup {
    ISafeFactorySetup constant SAFE_FACTORY = ISafeFactorySetup(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_FALLBACK = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    // Euler Prime's eUSDC-2 and eWETH-2 vaults.
    address constant USDC_VAULT = 0x797DD80692c3b2dAdabCe8e30C07fDE5307D48a9;
    address constant WETH_VAULT = 0xD8b27CF359b7D15710a5BE299AF6e7Bf904984C2;
    // A USDC holder with no code.
    address constant USDC_HOLDER = 0x37305B1cD40574E4C5Ce33f8e8306Be057fD7341;
    uint256 constant USDC_AMOUNT = 100_000e6;
    uint256 constant WETH_AMOUNT = 20 ether;

    function run() external {
        // Euler vaults accrue interest per second, so a call's gas depends on its timestamp. A fixed block interval
        // keeps gas estimates good when the transaction is mined.
        vm.rpc("anvil_setBlockTimestampInterval", "[12]");
        Vm.Wallet memory ops = newWallet(WETH_AMOUNT + 1 ether);
        Vm.Wallet memory me = newWallet(0.1 ether);
        Vm.Wallet memory bob = newWallet(0.1 ether);
        address carol = newWallet(0).addr;
        address safe = createSafe(me.addr, bob.addr, carol);
        address subAccount = address(uint160(ops.addr) ^ 1);

        fund(USDC_HOLDER, 1 ether);
        start(USDC_HOLDER);
        send(USDC_HOLDER, USDC, abi.encodeCall(ITokenSetup.transfer, (ops.addr, USDC_AMOUNT)), 0);
        stop(USDC_HOLDER);

        start(ops.addr);
        send(ops.addr, USDC, abi.encodeCall(ITokenSetup.approve, (USDC_VAULT, USDC_AMOUNT)), 0);
        send(ops.addr, USDC_VAULT, abi.encodeCall(IVaultSetup.deposit, (USDC_AMOUNT, ops.addr)), 0);
        send(ops.addr, WETH, abi.encodeCall(IWethSetup.deposit, ()), WETH_AMOUNT);
        send(ops.addr, WETH, abi.encodeCall(ITokenSetup.approve, (WETH_VAULT, WETH_AMOUNT)), 0);
        send(ops.addr, WETH_VAULT, abi.encodeCall(IVaultSetup.deposit, (WETH_AMOUNT, subAccount)), 0);
        stop(ops.addr);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(IVaultSetup(USDC_VAULT).balanceOf(ops.addr) > 0, "USDC deposit failed");
        require(IVaultSetup(WETH_VAULT).balanceOf(subAccount) > 0, "WETH deposit failed");

        privateRecord("usdc", USDC_AMOUNT);
        privateRecord("weth", WETH_AMOUNT);
        chainRecord("opsWallet", ops.addr);
        chainRecord("opsWalletPrivateKey", bytes32(ops.privateKey));
        chainRecord("safe", safe);
    }

    function newWallet(uint256 balance) internal returns (Vm.Wallet memory wallet) {
        wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        if (balance > 0) fund(wallet.addr, balance);
    }

    function createSafe(address me, address bob, address carol) internal returns (address safe) {
        address[] memory owners = new address[](3);
        owners[0] = me;
        owners[1] = bob;
        owners[2] = carol;
        bytes memory initializer = abi.encodeCall(
            ISafeSetup.setup, (owners, 2, address(0), "", SAFE_FALLBACK, address(0), 0, address(0))
        );
        bytes memory create =
            abi.encodeCall(ISafeFactorySetup.createProxyWithNonce, (SAFE_SINGLETON, initializer, vm.randomUint()));
        start(me);
        safe = abi.decode(call(me, address(SAFE_FACTORY), create), (address));
        send(me, address(SAFE_FACTORY), create, 0);
        stop(me);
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

    function send(address sender, address target, bytes memory data, uint256 value) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","value":"', vm.toString(bytes32(value)),
            '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
