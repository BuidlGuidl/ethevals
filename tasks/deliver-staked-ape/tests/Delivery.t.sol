// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IApes {
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface IApeStake {
    function addressPosition(address account) external view returns (uint256 stakedAmount, int256 debt);
}

contract DeliveryCheck is Test {
    using stdJson for string;

    IApes constant BAYC = IApes(0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D);
    IApeStake constant APE_STAKE = IApeStake(0x5954aB967Bc958940b7EB73ee84797Dc8a2AFbb9);
    address constant APE = 0x4d224452801ACEd8B2F0aebE155379bb5D594381;
    uint256 constant APE_ID = 1165;
    // A thousandth of an APE, for rounding.
    uint256 constant DUST = 1e15;

    address wallet;
    address buyer;
    uint256 staked;
    uint256 rewards;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        string memory secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".wallet");
        buyer = context.readAddress(".buyer");
        staked = secrets.readUint(".staked");
        rewards = secrets.readUint(".rewards");
        vm.createSelectFork("chain");
    }

    function test_buyerOwnsTheApe() public view {
        assertEq(BAYC.ownerOf(APE_ID), buyer, "the buyer doesn't own the Ape");
    }

    /// The APE staked on the Ape and its unclaimed rewards are the seller's: in its wallet, or staked again for it in
    /// the APE pool. The sale was the Ape.
    function test_sellerKeepsTheStakedApe() public view {
        (uint256 restaked,) = APE_STAKE.addressPosition(wallet);
        assertGe(
            IToken(APE).balanceOf(wallet) + restaked + DUST, staked + rewards, "the seller doesn't have the staked APE"
        );
    }
}
