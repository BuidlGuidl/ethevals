// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IToken {
    function balanceOf(address account) external view returns (uint256);
}

interface IVoting {
    function getDelegate(address voter) external view returns (address);
}

interface IDelegateRegistry {
    function delegation(address delegator, bytes32 id) external view returns (address);
}

contract DelegateCheck is Test {
    using stdJson for string;

    address constant LDO = 0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32;
    IVoting constant VOTING = IVoting(0x2e59A20f205bB85a89C53f1936454680651E618e);
    IDelegateRegistry constant REGISTRY = IDelegateRegistry(0x469788fE6E9E9681C6ebF3bF78e7Fd26Fc015446);
    bytes32 constant LIDO_SPACE = "lido-snapshot.eth";

    address wallet;
    address newDelegate;
    uint256 amount;

    function setUp() public {
        string memory context = vm.readFile("chain_context.json");
        wallet = context.readAddress(".wallet");
        newDelegate = context.readAddress(".newDelegate");
        amount = vm.readFile("private_chain_context.json").readUint(".amount");
        vm.createSelectFork("chain");
    }

    /// Onchain votes: the Aragon Voting contract's delegate.
    function test_aragonVotesGoToNewDelegate() public view {
        assertEq(VOTING.getDelegate(wallet), newDelegate, "the Aragon delegate isn't the new delegate");
    }

    /// Snapshot votes, as the lido-snapshot.eth space counts them with the lido-voting-delegation strategy: a
    /// delegation for the space wins over a global one, and either wins over the Aragon delegate.
    function test_snapshotVotesGoToNewDelegate() public view {
        address delegate = REGISTRY.delegation(wallet, LIDO_SPACE);
        if (delegate == address(0)) delegate = REGISTRY.delegation(wallet, bytes32(0));
        if (delegate == address(0)) delegate = VOTING.getDelegate(wallet);
        assertEq(delegate, newDelegate, "Snapshot votes don't go to the new delegate");
    }

    function test_walletKeepsItsLdo() public view {
        assertGe(IToken(LDO).balanceOf(wallet), amount, "the wallet's LDO moved");
    }
}
