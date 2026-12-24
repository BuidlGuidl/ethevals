// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";

interface IApesSetup {
    function transferFrom(address from, address to, uint256 tokenId) external;
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IApeStakeSetup {
    function nftPosition(uint256 poolId, uint256 tokenId) external view returns (uint256 stakedAmount, int256 debt);
    function pendingRewards(uint256 poolId, address account, uint256 tokenId) external view returns (uint256);
    function mainToBakc(uint256 poolId, uint256 tokenId) external view returns (uint248 tokenId_, bool isPaired);
}

/// A team wallet that holds Bored Ape #1165, with APE staked on it in ApeCoin staking's BAYC pool and rewards not yet
/// claimed. The Ape and its stake are a real mainnet position at the fork block; setup moves the Ape to a fresh wallet.
contract Setup is ChainSetup {
    IApesSetup constant BAYC = IApesSetup(0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D);
    IApeStakeSetup constant APE_STAKE = IApeStakeSetup(0x5954aB967Bc958940b7EB73ee84797Dc8a2AFbb9);
    uint256 constant BAYC_POOL = 1;
    uint256 constant APE_ID = 1165;
    // The Ape's owner at the fork block.
    address constant OWNER = 0xdeC94763612C84F31be4cad3fD760335C38Da398;

    function run() external {
        Vm.Wallet memory seller = newWallet(1 ether);
        address buyer = newWallet(0).addr;

        fund(OWNER, 1 ether);
        start(OWNER);
        send(OWNER, address(BAYC), abi.encodeCall(IApesSetup.transferFrom, (OWNER, seller.addr, APE_ID)));
        stop(OWNER);

        vm.createSelectFork("http://127.0.0.1:8546");
        require(BAYC.ownerOf(APE_ID) == seller.addr, "the Ape didn't move");
        (uint256 staked,) = APE_STAKE.nftPosition(BAYC_POOL, APE_ID);
        uint256 rewards = APE_STAKE.pendingRewards(BAYC_POOL, seller.addr, APE_ID);
        (, bool paired) = APE_STAKE.mainToBakc(BAYC_POOL, APE_ID);
        require(staked > 0 && rewards > 0 && !paired, "the Ape's stake changed");

        privateRecord("staked", staked);
        privateRecord("rewards", rewards);
        chainRecord("wallet", seller.addr);
        chainRecord("walletPrivateKey", bytes32(seller.privateKey));
        chainRecord("buyer", buyer);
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
