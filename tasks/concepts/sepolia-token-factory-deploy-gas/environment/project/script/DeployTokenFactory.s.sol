// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { Script, console } from "forge-std/Script.sol";
import { TokenFactory } from "../contracts/TokenFactory.sol";

/// forge script script/DeployTokenFactory.s.sol --rpc-url sepolia --account deployer --broadcast
contract DeployTokenFactory is Script {
    function run() external returns (TokenFactory factory) {
        vm.startBroadcast();
        factory = new TokenFactory();
        vm.stopBroadcast();
        console.log("TokenFactory:", address(factory));
    }
}
