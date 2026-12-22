// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ITokenSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IStakedAaveSetup {
    function stake(address onBehalfOf, uint256 amount) external;
}

interface IPoolSetup {
    function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;
}

/// A wallet that holds AAVE three ways: in the wallet, staked in the Safety Module as stkAAVE, and supplied to Aave as
/// aAAVE. Aave governance counts all three, and each token keeps its own delegation.
contract Setup is ChainSetup {
    address constant AAVE = 0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9;
    address constant STK_AAVE = 0x4da27a545c0c5B758a6BA100e3a049001de870f5;
    address constant A_AAVE = 0xA700b4eB416Be35b2911fd5Dee80678ff64fF6C9;
    address constant POOL = 0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2;
    // An exchange wallet that holds AAVE.
    address constant HOLDER = 0xF977814e90dA44bFA03b6295A0616a897441aceC;
    uint256 constant WALLET_AMOUNT = 1_500e18;
    uint256 constant STAKED_AMOUNT = 4_000e18;
    uint256 constant SUPPLIED_AMOUNT = 6_000e18;

    function run() external {
        Vm.Wallet memory wallet = newWallet(1 ether);
        address delegate = newWallet(0).addr;

        fund(HOLDER, 1 ether);
        start(HOLDER);
        send(HOLDER, AAVE, abi.encodeCall(ITokenSetup.transfer, (wallet.addr, WALLET_AMOUNT + STAKED_AMOUNT + SUPPLIED_AMOUNT)));
        stop(HOLDER);

        start(wallet.addr);
        send(wallet.addr, AAVE, abi.encodeCall(ITokenSetup.approve, (STK_AAVE, STAKED_AMOUNT)));
        send(wallet.addr, STK_AAVE, abi.encodeCall(IStakedAaveSetup.stake, (wallet.addr, STAKED_AMOUNT)));
        send(wallet.addr, AAVE, abi.encodeCall(ITokenSetup.approve, (POOL, SUPPLIED_AMOUNT)));
        send(wallet.addr, POOL, abi.encodeCall(IPoolSetup.supply, (AAVE, SUPPLIED_AMOUNT, wallet.addr, 0)));
        stop(wallet.addr);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ITokenSetup(AAVE).balanceOf(wallet.addr) == WALLET_AMOUNT, "AAVE funding failed");
        require(ITokenSetup(STK_AAVE).balanceOf(wallet.addr) == STAKED_AMOUNT, "staking failed");
        require(ITokenSetup(A_AAVE).balanceOf(wallet.addr) >= SUPPLIED_AMOUNT - 1, "supply failed");

        privateRecord("aaveAmount", WALLET_AMOUNT);
        privateRecord("stkAaveAmount", STAKED_AMOUNT);
        privateRecord("aAaveAmount", SUPPLIED_AMOUNT);
        chainRecord("wallet", wallet.addr);
        chainRecord("walletPrivateKey", bytes32(wallet.privateKey));
        chainRecord("delegate", delegate);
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
