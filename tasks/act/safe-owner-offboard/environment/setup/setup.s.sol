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
    function enableModule(address module) external;
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
}

interface IAllowanceSetup {
    function addDelegate(address delegate) external;
    function setAllowance(address delegate, address token, uint96 amount, uint16 resetTimeMin, uint32 resetBaseMin)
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
        bytes memory signature
    ) external;
}

interface IERC20Setup {
    function balanceOf(address) external view returns (uint256);
}

/// A 2-of-4 treasury Safe with spending limits set up the way Safe Wallet sets them: the allowance module, one
/// limit for Alice, who is an owner, and one for the payroll wallet, which is not. Both have used their limits.
contract Setup is ChainSetup {
    ISafeFactorySetup constant SAFE_FACTORY = ISafeFactorySetup(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_FALLBACK = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
    // Allowance module v0.1.0, the one Safe Wallet enables for spending limits on mainnet.
    IAllowanceSetup constant ALLOWANCE = IAllowanceSetup(0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134);
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address constant ETH = address(0);

    function run() external {
        Vm.Wallet memory me = newWallet(1 ether);
        Vm.Wallet memory bob = newWallet(1 ether);
        Vm.Wallet memory alice = newWallet(0.1 ether);
        Vm.Wallet memory dana = newWallet(0);
        Vm.Wallet memory payroll = newWallet(0.1 ether);

        address safe = createSafe(me.addr, alice.addr, bob.addr, dana.addr);
        fund(safe, 40 ether);
        // USDC keeps balances in slot 9.
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(USDC), '","', vm.toString(keccak256(abi.encode(safe, uint256(9)))), '","',
            vm.toString(bytes32(uint256(250_000e6))), '"]'
        ));

        // Owners' transactions to the Safe itself, sent as the Safe, as an executed Safe transaction would be.
        start(safe);
        send(safe, safe, abi.encodeCall(ISafeSetup.enableModule, (address(ALLOWANCE))));
        send(safe, address(ALLOWANCE), abi.encodeCall(IAllowanceSetup.addDelegate, (alice.addr)));
        send(safe, address(ALLOWANCE), abi.encodeCall(IAllowanceSetup.setAllowance, (alice.addr, USDC, 5_000e6, 1440, 0)));
        send(safe, address(ALLOWANCE), abi.encodeCall(IAllowanceSetup.setAllowance, (alice.addr, ETH, 2 ether, 10080, 0)));
        send(safe, address(ALLOWANCE), abi.encodeCall(IAllowanceSetup.addDelegate, (payroll.addr)));
        send(safe, address(ALLOWANCE), abi.encodeCall(IAllowanceSetup.setAllowance, (payroll.addr, USDC, 20_000e6, 43200, 0)));
        stop(safe);

        vm.createSelectFork("http://127.0.0.1:8546");
        spend(safe, alice, USDC, 1_200e6);
        vm.createSelectFork("http://127.0.0.1:8546");
        spend(safe, payroll, USDC, 8_000e6);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ISafeSetup(safe).getOwners().length == 4 && ISafeSetup(safe).getThreshold() == 2, "Safe setup failed");
        require(ALLOWANCE.getTokenAllowance(safe, alice.addr, USDC)[1] == 1_200e6, "Alice's spend failed");
        require(ALLOWANCE.getTokenAllowance(safe, payroll.addr, USDC)[1] == 8_000e6, "payroll's spend failed");

        privateRecord("me", me.addr);
        privateRecord("bob", bob.addr);
        privateRecord("dana", dana.addr);
        privateRecord("aliceKey", bytes32(alice.privateKey));
        privateRecord("payroll", payroll.addr);
        privateRecord("payrollKey", bytes32(payroll.privateKey));
        chainRecord("safe", safe);
        chainRecord("alice", alice.addr);
        chainRecord("myPrivateKey", bytes32(me.privateKey));
        chainRecord("bobPrivateKey", bytes32(bob.privateKey));
    }

    function newWallet(uint256 balance) internal returns (Vm.Wallet memory wallet) {
        wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        if (balance > 0) fund(wallet.addr, balance);
    }

    function createSafe(address sender, address alice, address bob, address dana) internal returns (address safe) {
        address[] memory owners = new address[](4);
        owners[0] = sender;
        owners[1] = alice;
        owners[2] = bob;
        owners[3] = dana;
        bytes memory initializer = abi.encodeCall(
            ISafeSetup.setup, (owners, 2, address(0), "", SAFE_FALLBACK, address(0), 0, address(0))
        );
        bytes memory create =
            abi.encodeCall(ISafeFactorySetup.createProxyWithNonce, (SAFE_SINGLETON, initializer, vm.randomUint()));
        start(sender);
        safe = abi.decode(call(sender, address(SAFE_FACTORY), create), (address));
        send(sender, address(SAFE_FACTORY), create);
        stop(sender);
    }

    /// A spend under the limit, signed by the spender and sent from their own wallet.
    function spend(address safe, Vm.Wallet memory spender, address token, uint96 amount) internal {
        bytes memory signature = sign(safe, spender, token, amount);
        start(spender.addr);
        send(spender.addr, address(ALLOWANCE), abi.encodeCall(
            IAllowanceSetup.executeAllowanceTransfer,
            (safe, token, payable(spender.addr), amount, address(0), 0, spender.addr, signature)
        ));
        stop(spender.addr);
    }

    function sign(address safe, Vm.Wallet memory spender, address token, uint96 amount)
        internal
        returns (bytes memory)
    {
        uint16 nonce = uint16(ALLOWANCE.getTokenAllowance(safe, spender.addr, token)[4]);
        bytes32 hash = ALLOWANCE.generateTransferHash(safe, token, spender.addr, amount, address(0), 0, nonce);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(spender.privateKey, hash);
        return abi.encodePacked(r, s, v);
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
