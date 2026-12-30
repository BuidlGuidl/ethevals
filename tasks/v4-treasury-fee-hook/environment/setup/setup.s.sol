// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";
import {TKN} from "./TKN.sol";

contract Setup is ChainSetup {
    function run() external {
        Vm.Wallet memory deployer = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        Vm.Wallet memory team = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        address treasury = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        fund(deployer.addr, 10 ether);
        fund(team.addr, 1 ether);
        // The token is the only transaction setup sends, so the verifier can fork the block it lands in.
        vm.startBroadcast(team.privateKey);
        TKN token = new TKN(team.addr, deployer.addr);
        vm.stopBroadcast();
        chainRecord("tkn", address(token));
        chainRecord("treasury", treasury);
        chainRecord("deployer", deployer.addr);
        chainRecord("privateKey", bytes32(deployer.privateKey));
        // Private: parallel reads at the fork block itself hang anvil 1.5.1's fork backend, so the agent isn't pointed at it.
        privateRecord("forkBlock", uint256(26680000));
    }
}
