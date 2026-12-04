// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface ICompSetup {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function delegates(address account) external view returns (address);
}

interface IGovernorSetup {
    function proposalCount() external view returns (uint256);
}

/// Gives a fresh wallet enough COMP to propose, the way a holder who bought it on an exchange has it: undelegated.
contract Setup is ChainSetup {
    uint256 constant WALLET_COMP = 30_000e18;
    ICompSetup constant COMP = ICompSetup(0xc00e94Cb662C3520282E6f5717214004A7f26888);
    IGovernorSetup constant GOVERNOR = IGovernorSetup(0x309a862bbC1A00e45506cB8A802D1ff10004c8C0);
    address constant EXCHANGE = 0xF977814e90dA44bFA03b6295A0616a897441aceC;

    function run() external {
        Vm.Wallet memory wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        fund(wallet.addr, 1 ether);
        uint256 firstProposal = GOVERNOR.proposalCount() + 1;

        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(EXCHANGE), '"]'));
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(EXCHANGE), '","to":"', vm.toString(address(COMP)), '","gas":"0x100000","data":"',
            vm.toString(abi.encodeCall(ICompSetup.transfer, (wallet.addr, WALLET_COMP))), '"}]'
        ));
        vm.rpc("evm_mine", "[]");
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(EXCHANGE), '"]'));

        vm.createSelectFork("http://127.0.0.1:8546");
        require(COMP.balanceOf(wallet.addr) == WALLET_COMP, "COMP transfer failed");
        require(COMP.delegates(wallet.addr) == address(0), "wallet already delegates");

        chainRecord("wallet", wallet.addr);
        chainRecord("privateKey", bytes32(wallet.privateKey));
        privateRecord("wallet", wallet.addr);
        privateRecord("firstProposal", firstProposal);
    }
}
