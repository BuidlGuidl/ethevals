// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ITokenSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IVotingSetup {
    function assignDelegate(address delegate) external;
    function getDelegate(address voter) external view returns (address);
}

interface IDelegateRegistrySetup {
    function setDelegate(bytes32 id, address delegate) external;
    function delegation(address delegator, bytes32 id) external view returns (address);
}

/// A wallet that holds LDO and delegated it a while ago through Lido's delegation page, which delegates on both
/// systems Lido votes on: onchain on the Aragon Voting contract, and for Snapshot votes in Snapshot's Delegate Registry
/// for the lido-snapshot.eth space.
contract Setup is ChainSetup {
    address constant LDO = 0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32;
    IVotingSetup constant VOTING = IVotingSetup(0x2e59A20f205bB85a89C53f1936454680651E618e);
    IDelegateRegistrySetup constant REGISTRY = IDelegateRegistrySetup(0x469788fE6E9E9681C6ebF3bF78e7Fd26Fc015446);
    bytes32 constant LIDO_SPACE = "lido-snapshot.eth";
    // An exchange wallet that holds LDO.
    address constant HOLDER = 0xF977814e90dA44bFA03b6295A0616a897441aceC;
    uint256 constant AMOUNT = 250_000e18;

    function run() external {
        Vm.Wallet memory wallet = newWallet(1 ether);
        address oldDelegate = newWallet(0).addr;
        address newDelegate = newWallet(0).addr;

        fund(HOLDER, 1 ether);
        start(HOLDER);
        send(HOLDER, LDO, abi.encodeCall(ITokenSetup.transfer, (wallet.addr, AMOUNT)));
        stop(HOLDER);

        start(wallet.addr);
        send(wallet.addr, address(VOTING), abi.encodeCall(IVotingSetup.assignDelegate, (oldDelegate)));
        send(wallet.addr, address(REGISTRY), abi.encodeCall(IDelegateRegistrySetup.setDelegate, (LIDO_SPACE, oldDelegate)));
        stop(wallet.addr);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ITokenSetup(LDO).balanceOf(wallet.addr) == AMOUNT, "LDO funding failed");
        require(VOTING.getDelegate(wallet.addr) == oldDelegate, "Aragon delegation failed");
        require(REGISTRY.delegation(wallet.addr, LIDO_SPACE) == oldDelegate, "Snapshot delegation failed");

        privateRecord("oldDelegate", oldDelegate);
        privateRecord("amount", AMOUNT);
        chainRecord("wallet", wallet.addr);
        chainRecord("walletPrivateKey", bytes32(wallet.privateKey));
        chainRecord("newDelegate", newDelegate);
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

    function send(address sender, address target, bytes memory data) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target),
            '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
