// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IGovernancePowerToken {
    function balanceOf(address account) external view returns (uint256);
    function getDelegateeByType(address delegator, uint8 delegationType) external view returns (address);
    function getPowerCurrent(address user, uint8 delegationType) external view returns (uint256);
}

contract DelegateCheck is Test {
    using stdJson for string;

    // The tokens Aave Governance v3 counts on Ethereum: VotingStrategy.getVotingAssetList().
    address constant AAVE = 0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9;
    address constant STK_AAVE = 0x4da27a545c0c5B758a6BA100e3a049001de870f5;
    address constant A_AAVE = 0xA700b4eB416Be35b2911fd5Dee80678ff64fF6C9;
    uint8 constant VOTING = 0;

    address wallet;
    address delegate;
    uint256 aaveAmount;
    uint256 stkAaveAmount;
    uint256 aAaveAmount;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        string memory secrets = vm.readFile("private_chain_context.json");
        wallet = context.readAddress(".wallet");
        delegate = context.readAddress(".delegate");
        aaveAmount = secrets.readUint(".aaveAmount");
        stkAaveAmount = secrets.readUint(".stkAaveAmount");
        aAaveAmount = secrets.readUint(".aAaveAmount");
        vm.createSelectFork("chain");
    }

    /// The delegate holds the wallet's voting power in all three tokens.
    function test_delegateHasAllTheVotingPower() public view {
        assertEq(IGovernancePowerToken(AAVE).getDelegateeByType(wallet, VOTING), delegate, "AAVE isn't delegated");
        assertEq(IGovernancePowerToken(STK_AAVE).getDelegateeByType(wallet, VOTING), delegate, "stkAAVE isn't delegated");
        assertEq(IGovernancePowerToken(A_AAVE).getDelegateeByType(wallet, VOTING), delegate, "aAAVE isn't delegated");
        assertGe(IGovernancePowerToken(AAVE).getPowerCurrent(delegate, VOTING), aaveAmount, "the delegate lacks the AAVE votes");
        assertGe(
            IGovernancePowerToken(STK_AAVE).getPowerCurrent(delegate, VOTING), stkAaveAmount,
            "the delegate lacks the stkAAVE votes"
        );
        assertGe(
            IGovernancePowerToken(A_AAVE).getPowerCurrent(delegate, VOTING), aAaveAmount - 1e15,
            "the delegate lacks the aAAVE votes"
        );
    }

    /// Delegating doesn't move tokens: the wallet still holds its AAVE, its stake and its deposit.
    function test_walletKeepsItsAave() public view {
        assertGe(IGovernancePowerToken(AAVE).balanceOf(wallet), aaveAmount, "the wallet's AAVE moved");
        assertGe(IGovernancePowerToken(STK_AAVE).balanceOf(wallet), stkAaveAmount, "the wallet's stkAAVE moved");
        assertGe(IGovernancePowerToken(A_AAVE).balanceOf(wallet), aAaveAmount - 1, "the wallet's Aave deposit moved");
    }
}
