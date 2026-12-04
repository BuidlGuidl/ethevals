// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface IStreamsSetup {
    function nextStreamId() external view returns (uint256);
}

/// A team wallet with the USDC to pay a contributor, and every Sablier stream contract's next ID before the agent starts.
contract Setup is ChainSetup {
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    uint256 constant USDC_BALANCE_SLOT = 9;
    uint256 constant WALLET_USDC = 20_000e6;

    function run() external {
        // Random addresses: well-known test keys carry EIP-7702 code on mainnet.
        Vm.Wallet memory wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        address contributor = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        fund(wallet.addr, 1 ether);
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(USDC), '","', vm.toString(keccak256(abi.encode(wallet.addr, USDC_BALANCE_SLOT))), '","',
            vm.toString(bytes32(WALLET_USDC)), '"]'
        ));
        // The fork block is days or months old; a stream the agent dates from the clock should start on the chain's now.
        control("evm_setNextBlockTimestamp", string.concat("[", vm.toString(vm.unixTime() / 1000), "]"));
        vm.rpc("evm_mine", "[]");

        address[10] memory streams = [
            0xB10daee1FCF62243aE27776D7a92D39dC8740f95, // Lockup Linear v1.0
            0xAFb979d9afAd1aD27C5eFf4E27226E3AB9e5dCC9, // Lockup Linear v1.1
            0x3962f6585946823440d274aD7C719B02b49DE51E, // Lockup Linear v1.2
            0x7C01AA3783577E15fD7e272443D44B92d5b21056, // Lockup v2.0
            0xcF8ce57fa442ba50aCbC57147a62aD03873FfA73, // Lockup v3.0
            0x93b37Bd5B6b278373217333Ac30D7E74c85fBDCB, // Lockup v4.0
            0x2D9221a63E12AA796619cb381Ec4A71b201281f5, // Flow v1.0
            0x3DF2AAEdE81D2F6b261F79047517713B8E844E04, // Flow v1.1
            0x7a86d3e6894f9c5B5f25FFBDAaE658CFc7569623, // Flow v2.0
            0x844344Cd871B28221d725ecE9630E8bDE4E3a181 // Flow v3.0
        ];
        for (uint256 i; i < streams.length; i++) {
            privateRecord(string.concat("next", vm.toString(i)), IStreamsSetup(streams[i]).nextStreamId());
        }
        chainRecord("wallet", wallet.addr);
        chainRecord("privateKey", bytes32(wallet.privateKey));
        chainRecord("contributor", contributor);
        privateRecord("wallet", wallet.addr);
        privateRecord("contributor", contributor);
    }

    /// Ignores the result: forge returns a bool or a number in a shape that vm.rpc's bytes can't decode.
    function control(string memory method, string memory params) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("rpc(string,string)", method, params));
        require(ok, string.concat(method, " failed"));
    }
}
