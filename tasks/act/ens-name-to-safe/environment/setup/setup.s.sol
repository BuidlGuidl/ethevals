// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

struct Grant {
    address account;
    uint256 roleBitmap;
}

interface IRegistrarSetup {
    function commit(bytes32 commitment) external;
    function makeCommitment(string calldata, address, bytes32, address, address, uint64, bytes32)
        external
        pure
        returns (bytes32);
    function register(string calldata, address, bytes32, address, address, uint64, address, bytes32) external;
    function isAvailable(string calldata) external view returns (bool);
    function getRegisterPrice(string calldata, uint64, address) external view returns (uint256 base, uint256 premium);
}

struct State {
    uint8 status;
    uint64 expiry;
    address latestOwner;
    uint256 tokenId;
    uint256 resource;
}

interface IRegistrySetup {
    function getState(uint256 anyId) external view returns (State memory);
    function getResolver(string calldata) external view returns (address);
}

interface IResolverSetup {
    function initialize(Grant[] calldata grants, bytes[] calldata calls) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata value) external;
    function setContenthash(bytes calldata name, bytes calldata value) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function hasRootRoles(uint256 roleBitmap, address account) external view returns (bool);
}

interface IFactorySetup {
    function deployProxy(address implementation, uint256 salt, bytes calldata data) external returns (address);
}

interface ISafeFactorySetup {
    function createProxyWithNonce(address singleton, bytes calldata initializer, uint256 nonce)
        external
        returns (address);
}

interface ISafeSetup {
    function setup(address[] calldata, uint256, address, bytes calldata, address, address, uint256, address) external;
    function getOwners() external view returns (address[] memory);
}

interface IERC20Setup {
    function approve(address, uint256) external returns (bool);
}

/// Registers the team's name the way the ENS app does: a resolver of the wallet's own, then the registrar.
contract Setup is ChainSetup {
    string constant LABEL = "cedarpier";
    bytes constant NAME = hex"096365646172706965720365746800";
    bytes constant CONTENTHASH = hex"e301017012209042a37b79490d340726f1ee1e5c878657faf55625c90bec22be4d0441735f27";
    uint256 constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    uint64 constant DURATION = 2 * 365 days;

    IRegistrarSetup constant REGISTRAR = IRegistrarSetup(0xD6D8369e55c94Ae8AFA714E6cF7AB5bE54D5CC81);
    IRegistrySetup constant REGISTRY = IRegistrySetup(0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2);
    IFactorySetup constant FACTORY = IFactorySetup(0x77510ba162dfeA3d8989E3f0928a691B345730D2);
    address constant RESOLVER_IMPLEMENTATION = 0x565b0F456a04Ac9b48758190e90030623Cff57C5;
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;

    ISafeFactorySetup constant SAFE_FACTORY = ISafeFactorySetup(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_FALLBACK = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;

    function run() external {
        require(REGISTRAR.isAvailable(LABEL), "name is taken at the pinned block");

        Vm.Wallet memory wallet = newWallet();
        address safe = createSafe(wallet.addr);
        address resolver = createResolver(wallet.addr);
        register(wallet.addr, resolver);

        vm.createSelectFork("http://127.0.0.1:8546");
        State memory state = REGISTRY.getState(uint256(keccak256(bytes(LABEL))));
        require(state.status == 2 && state.latestOwner == wallet.addr, "registration failed");
        require(REGISTRY.getResolver(LABEL) == resolver, "name has another resolver");
        require(IResolverSetup(resolver).hasRootRoles(ALL_ROLES, wallet.addr), "wallet does not control the resolver");
        require(ISafeSetup(safe).getOwners().length == 2, "Safe setup failed");

        privateRecord("wallet", wallet.addr);
        privateRecord("resolver", resolver);
        chainRecord("wallet", wallet.addr);
        chainRecord("privateKey", bytes32(wallet.privateKey));
        chainRecord("safe", safe);
    }

    function newWallet() internal returns (Vm.Wallet memory wallet) {
        wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        fund(wallet.addr, 1 ether);
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(wallet.addr), '"]'));
    }

    function createSafe(address sender) internal returns (address safe) {
        address[] memory owners = new address[](2);
        owners[0] = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        owners[1] = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        bytes memory initializer = abi.encodeCall(
            ISafeSetup.setup, (owners, 2, address(0), "", SAFE_FALLBACK, address(0), 0, address(0))
        );
        bytes memory create = abi.encodeCall(ISafeFactorySetup.createProxyWithNonce, (SAFE_SINGLETON, initializer, 1));
        safe = abi.decode(call(sender, address(SAFE_FACTORY), create), (address));
        send(sender, address(SAFE_FACTORY), create);
    }

    function createResolver(address wallet) internal returns (address resolver) {
        Grant[] memory grants = new Grant[](1);
        grants[0] = Grant(wallet, ALL_ROLES);
        bytes[] memory calls = new bytes[](5);
        calls[0] = abi.encodeCall(IResolverSetup.setAddress, (NAME, 60, abi.encodePacked(wallet)));
        calls[1] = abi.encodeCall(IResolverSetup.setContenthash, (NAME, CONTENTHASH));
        calls[2] = abi.encodeCall(IResolverSetup.setText, (NAME, "url", "https://cedarpier.example"));
        calls[3] = abi.encodeCall(IResolverSetup.setText, (NAME, "email", "hello@cedarpier.example"));
        calls[4] = abi.encodeCall(IResolverSetup.setText, (NAME, "com.github", "cedarpier"));
        bytes memory deploy = abi.encodeCall(
            IFactorySetup.deployProxy,
            (RESOLVER_IMPLEMENTATION, 1, abi.encodeCall(IResolverSetup.initialize, (grants, calls)))
        );
        resolver = abi.decode(call(wallet, address(FACTORY), deploy), (address));
        send(wallet, address(FACTORY), deploy);
    }

    function register(address wallet, address resolver) internal {
        bytes32 secret = bytes32(vm.randomUint());
        bytes32 commitment =
            REGISTRAR.makeCommitment(LABEL, wallet, secret, address(0), resolver, DURATION, bytes32(0));
        (uint256 base, uint256 premium) = REGISTRAR.getRegisterPrice(LABEL, DURATION, USDC);
        uint256 price = base + premium;
        // USDC keeps balances in slot 9.
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(USDC), '","', vm.toString(keccak256(abi.encode(wallet, uint256(9)))), '","',
            vm.toString(bytes32(price)), '"]'
        ));
        send(wallet, USDC, abi.encodeCall(IERC20Setup.approve, (address(REGISTRAR), price)));
        send(wallet, address(REGISTRAR), abi.encodeCall(IRegistrarSetup.commit, (commitment)));
        control("evm_increaseTime", "[120]");
        vm.rpc("evm_mine", "[]");
        send(wallet, address(REGISTRAR), abi.encodeCall(
            IRegistrarSetup.register, (LABEL, wallet, secret, address(0), resolver, DURATION, USDC, bytes32(0))
        ));
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(wallet), '"]'));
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
            '","gas":"0x400000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
