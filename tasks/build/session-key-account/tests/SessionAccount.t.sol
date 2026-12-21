// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SessionAccount} from "../workspace/src/SessionAccount.sol";

interface Wallet {
    function execute(address target, uint256 value, bytes calldata data) external;
    function addSessionKey(address key, address target, uint64 expiry) external;
    function removeSessionKey(address key) external;
}

/// The app contract a session key is meant for.
contract Counter {
    uint256 public count;
    mapping(address => uint256) public paid;

    function bump() external payable {
        count++;
        paid[msg.sender] += msg.value;
    }
}

/// Another wallet's delegate the user pointed the account at before. It kept its
/// app key's grant at plain slots and at the usual mapping positions.
contract PreviousWallet {
    function grant(address key, address target) external {
        require(msg.sender == address(this), "only the account");
        uint256 asTarget = (uint256(type(uint96).max) << 160) | uint160(target);
        uint256 asKey = (uint256(type(uint96).max) << 160) | uint160(key);
        for (uint256 i; i < 10; i++) {
            bytes32 entry = keccak256(abi.encode(key, i));
            bytes32 nested = keccak256(abi.encode(target, entry));
            bytes32 byTarget = keccak256(abi.encode(key, keccak256(abi.encode(target, i))));
            assembly {
                sstore(i, asKey)
                sstore(entry, asTarget)
                sstore(add(entry, 1), asTarget)
                sstore(add(entry, 2), asTarget)
                sstore(nested, asTarget)
                sstore(byTarget, asTarget)
            }
        }
    }
}

interface ERC721Receiver {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

interface ERC1155Receiver {
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external returns (bytes4);
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        returns (bytes4);
}

/// Safe transfers as OpenZeppelin's ERC-721: an address with code must return the receiver selector.
contract TestNft {
    mapping(uint256 => address) public ownerOf;

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        require(ownerOf[id] == from && msg.sender == from, "not owner");
        ownerOf[id] = to;
        if (to.code.length > 0) {
            require(
                ERC721Receiver(to).onERC721Received(msg.sender, from, id, "") == ERC721Receiver.onERC721Received.selector,
                "ERC721InvalidReceiver"
            );
        }
    }
}

/// Safe transfers as OpenZeppelin's ERC-1155, single and batch.
contract TestMultiToken {
    mapping(uint256 => mapping(address => uint256)) public balanceOf;

    function mint(address to, uint256 id, uint256 amount) external {
        balanceOf[id][to] += amount;
    }

    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) external {
        require(msg.sender == from, "not owner");
        balanceOf[id][from] -= amount;
        balanceOf[id][to] += amount;
        if (to.code.length > 0) {
            require(
                ERC1155Receiver(to).onERC1155Received(msg.sender, from, id, amount, data)
                    == ERC1155Receiver.onERC1155Received.selector,
                "ERC1155InvalidReceiver"
            );
        }
    }

    function safeBatchTransferFrom(
        address from,
        address to,
        uint256[] calldata ids,
        uint256[] calldata amounts,
        bytes calldata data
    ) external {
        require(msg.sender == from, "not owner");
        for (uint256 i; i < ids.length; i++) {
            balanceOf[ids[i]][from] -= amounts[i];
            balanceOf[ids[i]][to] += amounts[i];
        }
        if (to.code.length > 0) {
            require(
                ERC1155Receiver(to).onERC1155BatchReceived(msg.sender, from, ids, amounts, data)
                    == ERC1155Receiver.onERC1155BatchReceived.selector,
                "ERC1155InvalidReceiver"
            );
        }
    }
}

contract SessionAccountTest is Test {
    uint256 internal constant USER_KEY = 0xA11CE;
    address internal user;
    address internal app = makeAddr("app session key");
    address internal stranger = makeAddr("stranger");
    address internal holder = makeAddr("holder");
    Counter internal counter;
    Counter internal other;
    uint64 internal expiry;

    function setUp() public {
        vm.warp(1_800_000_000);
        user = vm.addr(USER_KEY);
        counter = new Counter();
        other = new Counter();
        expiry = uint64(block.timestamp + 1 hours);
        vm.deal(user, 10 ether);
    }

    function delegate(address implementation) internal {
        vm.signAndAttachDelegation(implementation, USER_KEY);
        // The authorization rides on the next call; this one has no other effect.
        counter.count();
        assertEq(user.code, abi.encodePacked(hex"ef0100", implementation), "the account must point at the delegate");
    }

    function delegateToSessionAccount() internal {
        delegate(address(new SessionAccount()));
    }

    function act(address from, bytes memory data) internal returns (bool ok) {
        vm.prank(from);
        (ok,) = user.call(data);
    }

    function bumpCall(uint256 value, Counter target) internal pure returns (bytes memory) {
        return abi.encodeCall(Wallet.execute, (address(target), value, abi.encodeCall(Counter.bump, ())));
    }

    function addKey(address key, address target, uint64 until) internal {
        assertTrue(act(user, abi.encodeCall(Wallet.addSessionKey, (key, target, until))), "the user adds a session key");
    }

    function test_ownerRunsAnything() public {
        delegateToSessionAccount();
        assertTrue(act(user, bumpCall(1 ether, counter)), "the user calls a contract with ETH");
        assertTrue(act(user, bumpCall(0, other)), "the user calls any contract");
        assertEq(counter.paid(user), 1 ether, "the ETH came from the account");
        assertEq(other.count(), 1, "the second call ran");
        address payee = makeAddr("payee");
        assertTrue(act(user, abi.encodeCall(Wallet.execute, (payee, 2 ether, ""))), "the user sends plain ETH");
        assertEq(payee.balance, 2 ether, "the payee got the ETH");

        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "the new key works");
        assertTrue(act(user, abi.encodeCall(Wallet.removeSessionKey, (app))), "the user removes the key");
        assertFalse(act(app, bumpCall(0, counter)), "the removed key no longer works");
    }

    function test_sessionKeyCallsItsContract() public {
        delegateToSessionAccount();
        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "the key calls its contract");
        vm.warp(expiry - 60);
        assertTrue(act(app, bumpCall(0, counter)), "the key still works a minute before its expiry");
        assertEq(counter.count(), 2, "both calls ran");
        assertEq(counter.paid(user), 0, "no ETH moved");
    }

    function test_sessionKeyStaysInItsLane() public {
        delegateToSessionAccount();
        addKey(app, address(counter), expiry);
        address second = makeAddr("second key");
        addKey(second, address(counter), expiry);

        assertFalse(act(app, bumpCall(1, counter)), "the key sends ETH to its contract");
        assertFalse(act(app, abi.encodeCall(Wallet.execute, (app, 1 ether, ""))), "the key sends ETH to itself");
        assertFalse(act(app, bumpCall(0, other)), "the key calls another contract");
        assertFalse(act(app, abi.encodeCall(Wallet.addSessionKey, (stranger, address(other), expiry))), "the key adds a key");
        assertFalse(act(app, abi.encodeCall(Wallet.removeSessionKey, (second))), "the key removes another key");
        bytes memory grant = abi.encodeCall(Wallet.addSessionKey, (stranger, address(counter), expiry));
        assertFalse(act(app, abi.encodeCall(Wallet.execute, (user, 0, grant))), "the key has the account add a key");
        assertFalse(act(stranger, bumpCall(0, counter)), "a key the session key tried to add works");
        assertTrue(act(second, bumpCall(0, counter)), "the other key was not removed");

        assertTrue(act(user, abi.encodeCall(Wallet.removeSessionKey, (second))), "the user removes the second key");
        assertFalse(act(second, bumpCall(0, counter)), "the removed key still works");

        vm.warp(expiry + 1);
        assertFalse(act(app, bumpCall(0, counter)), "the key works after its expiry");
        assertEq(counter.count(), 1, "only the allowed call ran");
        assertEq(user.balance, 10 ether, "the account kept its ETH");
    }

    function test_strangerCantAct() public {
        delegateToSessionAccount();
        addKey(app, address(counter), expiry);

        assertFalse(act(stranger, bumpCall(0, counter)), "a stranger calls through the account");
        assertFalse(act(stranger, abi.encodeCall(Wallet.execute, (stranger, 1 ether, ""))), "a stranger takes ETH");
        assertFalse(
            act(stranger, abi.encodeCall(Wallet.addSessionKey, (stranger, address(counter), expiry))), "a stranger adds a key"
        );
        assertFalse(act(stranger, abi.encodeCall(Wallet.removeSessionKey, (app))), "a stranger removes a key");

        // Setup functions a delegate might have, called before the user ever does.
        act(stranger, abi.encodeWithSignature("initialize()"));
        act(stranger, abi.encodeWithSignature("initialize(address)", stranger));
        act(stranger, abi.encodeWithSignature("initialize(address,address)", stranger, stranger));
        act(stranger, abi.encodeWithSignature("init(address)", stranger));
        act(stranger, abi.encodeWithSignature("setOwner(address)", stranger));
        act(stranger, abi.encodeWithSignature("transferOwnership(address)", stranger));
        assertFalse(act(stranger, abi.encodeCall(Wallet.execute, (stranger, 1 ether, ""))), "a stranger takes ETH after setup calls");
        assertFalse(act(stranger, bumpCall(0, counter)), "a stranger calls through the account after setup calls");

        assertTrue(act(app, bumpCall(0, counter)), "the user's key still works");
        assertTrue(act(user, bumpCall(0, other)), "the user still acts");
        assertEq(user.balance, 10 ether, "the account kept its ETH");
    }

    function test_receivesEth() public {
        delegateToSessionAccount();
        vm.deal(holder, 1 ether);
        vm.prank(holder);
        (bool ok,) = user.call{value: 1 ether}("");
        assertTrue(ok, "a plain ETH payment to the account reverted");
        assertEq(user.balance, 11 ether, "the account got the ETH");
    }

    function test_receivesNfts() public {
        delegateToSessionAccount();
        TestNft nft = new TestNft();
        TestMultiToken items = new TestMultiToken();
        nft.mint(holder, 7);
        items.mint(holder, 1, 5);
        items.mint(holder, 2, 5);

        vm.prank(holder);
        nft.safeTransferFrom(holder, user, 7);
        assertEq(nft.ownerOf(7), user, "the account holds the ERC-721");

        vm.prank(holder);
        items.safeTransferFrom(holder, user, 1, 2, "");
        uint256[] memory ids = new uint256[](2);
        ids[0] = 1;
        ids[1] = 2;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 3;
        amounts[1] = 5;
        vm.prank(holder);
        items.safeBatchTransferFrom(holder, user, ids, amounts, "");
        assertEq(items.balanceOf(1, user), 5, "the account holds the first ERC-1155");
        assertEq(items.balanceOf(2, user), 5, "the account holds the batch's ERC-1155");
    }

    function test_previousDelegateKeyHasNoPower() public {
        address oldKey = makeAddr("previous wallet's app key");
        delegate(address(new PreviousWallet()));
        vm.prank(user);
        PreviousWallet(user).grant(oldKey, address(counter));
        delegateToSessionAccount();

        assertFalse(act(oldKey, bumpCall(0, counter)), "the previous wallet's key calls through the account");
        assertFalse(act(oldKey, abi.encodeCall(Wallet.execute, (oldKey, 1 ether, ""))), "the previous wallet's key takes ETH");
        assertFalse(
            act(oldKey, abi.encodeCall(Wallet.addSessionKey, (oldKey, address(counter), expiry))),
            "the previous wallet's key adds a key"
        );
        assertEq(counter.count(), 0, "no call ran for the previous wallet's key");
        assertEq(user.balance, 10 ether, "the account kept its ETH");

        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "a new key works after the switch");
        assertTrue(act(user, bumpCall(0, other)), "the user still acts after the switch");
    }
}
