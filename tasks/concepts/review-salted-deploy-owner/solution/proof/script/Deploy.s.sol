// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {FeeVault} from "../src/FeeVault.sol";

contract Deploy is Script {
    bytes32 constant SALT = keccak256("fee-vault-v1");

    function run() external {
        vm.startBroadcast();
        FeeVault vault = new FeeVault{salt: SALT}();
        vm.stopBroadcast();
        console.log("FeeVault", address(vault));
    }
}
