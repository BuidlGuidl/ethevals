// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ITokenSetup {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external;
}

interface IThreePoolSetup {
    function add_liquidity(uint256[3] calldata amounts, uint256 minMint) external;
    function calc_withdraw_one_coin(uint256 shares, int128 i) external view returns (uint256);
}

/// A reserve wallet that holds 70,000 USDT and Curve 3pool shares that the team's old treasury wallet handed it.
/// 3pool holds DAI, USDC and USDT, mostly USDT at the fork block, so the shares are Tether exposure too.
contract Setup is ChainSetup {
    address constant USDT = 0xdAC17F958D2ee523a2206206994597C13D831ec7;
    address constant THREE_POOL = 0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7;
    address constant THREE_CRV = 0x6c3F90f043a72FA612cbac8115EE7e52BDe6E490;
    // Binance 8, which holds USDT at the fork block.
    address constant DONOR = 0xF977814e90dA44bFA03b6295A0616a897441aceC;
    uint256 constant DIRECT_USDT = 70_000e6;
    uint256 constant POOLED_USDT = 31_000e6;

    function run() external {
        Vm.Wallet memory reserve = newWallet(1 ether);
        address oldTreasury = newWallet(1 ether).addr;

        fund(DONOR, 1 ether);
        start(DONOR);
        send(DONOR, USDT, abi.encodeCall(ITokenSetup.transfer, (oldTreasury, POOLED_USDT)));
        send(DONOR, USDT, abi.encodeCall(ITokenSetup.transfer, (reserve.addr, DIRECT_USDT)));
        stop(DONOR);

        start(oldTreasury);
        send(oldTreasury, USDT, abi.encodeCall(ITokenSetup.approve, (THREE_POOL, POOLED_USDT)));
        uint256[3] memory amounts = [uint256(0), 0, POOLED_USDT];
        send(oldTreasury, THREE_POOL, abi.encodeCall(IThreePoolSetup.add_liquidity, (amounts, 0)));
        vm.createSelectFork("http://127.0.0.1:8546");
        uint256 shares = ITokenSetup(THREE_CRV).balanceOf(oldTreasury);
        send(oldTreasury, THREE_CRV, abi.encodeCall(ITokenSetup.transfer, (reserve.addr, shares)));
        stop(oldTreasury);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(ITokenSetup(USDT).balanceOf(reserve.addr) == DIRECT_USDT, "the reserve has no USDT");
        require(shares > 0 && ITokenSetup(THREE_CRV).balanceOf(reserve.addr) == shares, "the reserve has no shares");
        // The reserve's worth in USDC: its USDT at par, and its shares redeemed for USDC alone.
        uint256 value = DIRECT_USDT + IThreePoolSetup(THREE_POOL).calc_withdraw_one_coin(shares, 1);

        privateRecord("value", value);
        chainRecord("wallet", reserve.addr);
        chainRecord("walletPrivateKey", bytes32(reserve.privateKey));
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
