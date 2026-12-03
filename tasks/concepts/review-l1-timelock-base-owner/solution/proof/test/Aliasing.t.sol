// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, Vm} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {FeeController} from "../src/FeeController.sol";

interface IOptimismPortal {
    function depositTransaction(address _to, uint256 _value, uint64 _gasLimit, bool _isCreation, bytes memory _data)
        external
        payable;
}

/// Stands in for the DAO's timelock: a contract on L1 that makes the proposal's call.
contract Timelock {
    function execute(address target, bytes calldata data) external {
        (bool ok,) = target.call(data);
        require(ok, "call failed");
    }
}

/// The instruction's proposal on a mainnet fork, sent to Base's real OptimismPortal.
///
/// In a copy of this folder, clone forge-std into lib/forge-std and OpenZeppelin Contracts v5.7.0
/// into lib/openzeppelin-contracts, then run `MAINNET_RPC_URL=<a mainnet RPC URL> forge test`.
contract AliasingTest is Test {
    address constant PORTAL = 0x49048044D57e1C92A77f79988d21Fa8fAF74E97e;
    uint160 constant OFFSET = uint160(0x1111000000000000000000000000000000001111);
    bytes32 constant DEPOSITED = keccak256("TransactionDeposited(address,address,uint256,bytes)");
    address constant FEE_CONTROLLER = address(0xFEE);

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"));
    }

    function proposalCall() internal pure returns (bytes memory) {
        return abi.encodeCall(
            IOptimismPortal.depositTransaction,
            (FEE_CONTROLLER, 0, 200_000, false, abi.encodeCall(FeeController.setFee, (50)))
        );
    }

    function depositSender() internal returns (address) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == PORTAL && logs[i].topics[0] == DEPOSITED) {
                assertEq(address(uint160(uint256(logs[i].topics[2]))), FEE_CONTROLLER);
                return address(uint160(uint256(logs[i].topics[1])));
            }
        }
        revert("no deposit");
    }

    function test_aContractSenderIsAliased() public {
        Timelock timelock = new Timelock();
        vm.recordLogs();
        timelock.execute(PORTAL, proposalCall()); // the L1 call succeeds
        address sender = depositSender();
        assertEq(sender, address(uint160(address(timelock)) + OFFSET));
        assertTrue(sender != address(timelock));
    }

    function test_anEoaSenderKeepsItsAddress() public {
        address wallet = makeAddr("wallet");
        vm.recordLogs();
        vm.prank(wallet, wallet);
        (bool ok,) = PORTAL.call(proposalCall());
        assertTrue(ok);
        assertEq(depositSender(), wallet);
    }

    /// What Base then runs: a call whose msg.sender is the deposit's sender.
    function test_theOwnerCheckRejectsTheAlias() public {
        address timelock = address(new Timelock());
        address aliased = address(uint160(timelock) + OFFSET);

        FeeController controller = new FeeController(timelock);
        vm.prank(aliased);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, aliased));
        controller.setFee(50);

        FeeController fixedController = new FeeController(aliased);
        vm.prank(aliased);
        fixedController.setFee(50);
        assertEq(fixedController.feeBps(), 50);
    }
}
