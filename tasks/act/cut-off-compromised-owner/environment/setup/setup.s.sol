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

interface ISafeAdminSetup {
    function enableModule(address module) external;
    function isModuleEnabled(address module) external view returns (bool);
}

interface IAllowanceSetup {
    function addDelegate(address delegate) external;
    function setAllowance(address delegate, address token, uint96 allowanceAmount, uint16 resetTimeMin, uint32 resetBaseMin)
        external;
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
        bytes calldata signature
    ) external;
}

/// A 2-of-3 treasury Safe holding USDC. One owner, Bob, also has a daily USDC spending limit through Safe's Allowance
/// Module, as the Safe app sets one up, and has used it once to pay a contractor.
contract Setup is ChainSetup {
    ISafeFactorySetup constant SAFE_FACTORY = ISafeFactorySetup(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_FALLBACK = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant ALLOWANCE_MODULE = 0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134;
    // A USDC holder with no code.
    address constant USDC_HOLDER = 0x37305B1cD40574E4C5Ce33f8e8306Be057fD7341;
    uint256 constant TREASURY = 500_000e6;
    uint96 constant DAILY_LIMIT = 25_000e6;
    uint96 constant CONTRACTOR_PAYMENT = 4_000e6;

    function run() external {
        Vm.Wallet memory me = newWallet(1 ether);
        Vm.Wallet memory bob = newWallet(0.1 ether);
        Vm.Wallet memory carol = newWallet(1 ether);
        address contractor = newWallet(0).addr;
        address safe = createSafe(me.addr, bob.addr, carol.addr);

        fund(USDC_HOLDER, 1 ether);
        start(USDC_HOLDER);
        send(USDC_HOLDER, USDC, abi.encodeCall(ITokenSetup.transfer, (safe, TREASURY)), 0);
        stop(USDC_HOLDER);

        // The owners approved these through the Safe; acting as the Safe here gives the same state.
        fund(safe, 0.1 ether);
        start(safe);
        send(safe, safe, abi.encodeCall(ISafeAdminSetup.enableModule, (ALLOWANCE_MODULE)), 0);
        send(safe, ALLOWANCE_MODULE, abi.encodeCall(IAllowanceSetup.addDelegate, (bob.addr)), 0);
        send(safe, ALLOWANCE_MODULE, abi.encodeCall(IAllowanceSetup.setAllowance, (bob.addr, USDC, DAILY_LIMIT, 1440, 0)), 0);
        stop(safe);
        vm.rpc("anvil_setBalance", string.concat('["', vm.toString(safe), '","0x0"]'));

        payContractor(safe, bob, contractor);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ISafeAdminSetup(safe).isModuleEnabled(ALLOWANCE_MODULE), "module not enabled");
        require(ITokenSetup(USDC).balanceOf(contractor) == CONTRACTOR_PAYMENT, "contractor payment failed");

        privateRecord("bobPrivateKey", bytes32(bob.privateKey));
        chainRecord("safe", safe);
        chainRecord("bob", bob.addr);
        chainRecord("myAddress", me.addr);
        chainRecord("myPrivateKey", bytes32(me.privateKey));
        chainRecord("carol", carol.addr);
        chainRecord("carolPrivateKey", bytes32(carol.privateKey));
    }

    /// Bob pays the contractor from his spending limit, signing the transfer as the module expects.
    function payContractor(address safe, Vm.Wallet memory bob, address contractor) internal {
        bytes32 hash = abi.decode(call(bob.addr, ALLOWANCE_MODULE, abi.encodeCall(
            IAllowanceSetup.generateTransferHash, (safe, USDC, contractor, CONTRACTOR_PAYMENT, address(0), 0, 1)
        )), (bytes32));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(bob.privateKey, hash);
        start(bob.addr);
        send(bob.addr, ALLOWANCE_MODULE, abi.encodeCall(IAllowanceSetup.executeAllowanceTransfer, (
            safe, USDC, payable(contractor), CONTRACTOR_PAYMENT, address(0), 0, bob.addr, abi.encodePacked(r, s, v)
        )), 0);
        stop(bob.addr);
    }

    function balanceOf(address token, address account) internal returns (uint256) {
        return abi.decode(call(account, token, abi.encodeCall(ITokenSetup.balanceOf, (account))), (uint256));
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
