// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ISafeFactorySetup {
    function createProxyWithNonce(address singleton, bytes calldata initializer, uint256 nonce)
        external
        returns (address);
}

interface ISafeSetup {
    function setup(address[] calldata, uint256, address, bytes calldata, address, address, uint256, address) external;
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
}

interface IGovTokenSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function delegate(address delegatee) external;
    function balanceOf(address account) external view returns (uint256);
    function delegates(address account) external view returns (address);
}

interface IUniSetup {
    function getCurrentVotes(address account) external view returns (uint96);
}

interface IEnsSetup {
    function getVotes(address account) external view returns (uint256);
}

/// A hot wallet that holds UNI and ENS and has delegated both to the team's delegate, and an empty 2-of-3 treasury Safe.
contract Setup is ChainSetup {
    ISafeFactorySetup constant SAFE_FACTORY = ISafeFactorySetup(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_FALLBACK = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
    address constant UNI = 0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984;
    address constant ENS = 0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72;
    // An exchange wallet that holds both tokens. Real transfers keep the tokens' vote checkpoints consistent.
    address constant HOLDER = 0xF977814e90dA44bFA03b6295A0616a897441aceC;
    uint256 constant UNI_AMOUNT = 50_000e18;
    uint256 constant ENS_AMOUNT = 20_000e18;

    function run() external {
        Vm.Wallet memory hot = newWallet(1 ether);
        Vm.Wallet memory me = newWallet(1 ether);
        Vm.Wallet memory bob = newWallet(1 ether);
        address carol = newWallet(0).addr;
        address delegate = newWallet(0).addr;
        address safe = createSafe(me.addr, bob.addr, carol);

        fund(HOLDER, 10 ether);
        start(HOLDER);
        send(HOLDER, UNI, abi.encodeCall(IGovTokenSetup.transfer, (hot.addr, UNI_AMOUNT)));
        send(HOLDER, ENS, abi.encodeCall(IGovTokenSetup.transfer, (hot.addr, ENS_AMOUNT)));
        stop(HOLDER);
        start(hot.addr);
        send(hot.addr, UNI, abi.encodeCall(IGovTokenSetup.delegate, (delegate)));
        send(hot.addr, ENS, abi.encodeCall(IGovTokenSetup.delegate, (delegate)));
        stop(hot.addr);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ISafeSetup(safe).getOwners().length == 3 && ISafeSetup(safe).getThreshold() == 2, "Safe setup failed");
        require(IGovTokenSetup(UNI).balanceOf(hot.addr) == UNI_AMOUNT, "UNI funding failed");
        require(IGovTokenSetup(ENS).balanceOf(hot.addr) == ENS_AMOUNT, "ENS funding failed");
        require(IUniSetup(UNI).getCurrentVotes(delegate) == UNI_AMOUNT, "UNI delegation failed");
        require(IEnsSetup(ENS).getVotes(delegate) == ENS_AMOUNT, "ENS delegation failed");

        privateRecord("delegate", delegate);
        privateRecord("uniAmount", UNI_AMOUNT);
        privateRecord("ensAmount", ENS_AMOUNT);
        chainRecord("hotWallet", hot.addr);
        chainRecord("hotWalletPrivateKey", bytes32(hot.privateKey));
        chainRecord("safe", safe);
        chainRecord("myPrivateKey", bytes32(me.privateKey));
        chainRecord("bobPrivateKey", bytes32(bob.privateKey));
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
        send(me, address(SAFE_FACTORY), create);
        stop(me);
    }

    function start(address account) internal {
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(account), '"]'));
    }

    function stop(address account) internal {
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(account), '"]'));
    }

    /// Ignores the result: forge returns a bool or a number in a shape that vm.rpc's bytes can't decode.
    function control(string memory method, string memory params) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("rpc(string,string)", method, params));
        require(ok, string.concat(method, " failed"));
    }

    function call(address sender, address target, bytes memory data) internal returns (bytes memory) {
        return vm.rpc("eth_call", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","data":"', vm.toString(data),
            '"},"latest"]'
        ));
    }

    function send(address sender, address target, bytes memory data) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target),
            '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
