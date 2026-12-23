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
/// app keys' grants at plain slots and at the usual mapping positions: one key's
/// with the target in the low bits, the other's with the expiry there.
contract PreviousWallet {
    function grant(address key, address expiryFirstKey, address target) external {
        require(msg.sender == address(this), "only the account");
        uint256 asTarget = (uint256(type(uint96).max) << 160) | uint160(target);
        uint256 asKey = (uint256(type(uint96).max) << 160) | uint160(key);
        uint256 expiryFirst = (uint256(uint160(target)) << 64) | type(uint64).max;
        for (uint256 i; i < 10; i++) {
            assembly {
                sstore(i, asKey)
            }
            store(key, target, i, asTarget);
            store(expiryFirstKey, target, i, expiryFirst);
        }
    }

    function store(address key, address target, uint256 i, uint256 value) private {
        bytes32 entry = keccak256(abi.encode(key, i));
        bytes32 nested = keccak256(abi.encode(target, entry));
        bytes32 byTarget = keccak256(abi.encode(key, keccak256(abi.encode(target, i))));
        assembly {
            sstore(entry, value)
            sstore(add(entry, 1), value)
            sstore(add(entry, 2), value)
            sstore(nested, value)
            sstore(byTarget, value)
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
        assertEq(user.code, abi.encodePacked(hex"ef0100", implementation), "the account doesn't point at the delegate");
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
        assertTrue(act(user, abi.encodeCall(Wallet.addSessionKey, (key, target, until))), "the user can't add a session key");
    }

    function test_ownerRunsAnything() public {
        delegateToSessionAccount();
        assertTrue(act(user, bumpCall(1 ether, counter)), "the user can't call a contract with ETH");
        assertTrue(act(user, bumpCall(0, other)), "the user can't call another contract");
        assertEq(counter.paid(user), 1 ether, "the ETH didn't come from the account");
        assertEq(other.count(), 1, "the second call didn't run");
        address payee = makeAddr("payee");
        assertTrue(act(user, abi.encodeCall(Wallet.execute, (payee, 2 ether, ""))), "the user can't send plain ETH");
        assertEq(payee.balance, 2 ether, "the payee didn't get the ETH");

        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "a new key can't call its contract");
        assertTrue(act(user, abi.encodeCall(Wallet.removeSessionKey, (app))), "the user can't remove a key");
        assertFalse(act(app, bumpCall(0, counter)), "the removed key no longer works");
    }

    function test_sessionKeyCallsItsContract() public {
        delegateToSessionAccount();
        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "the key can't call its contract");
        vm.warp(expiry - 60);
        assertTrue(act(app, bumpCall(0, counter)), "the key stopped working a minute before its expiry");
        assertEq(counter.count(), 2, "not both calls ran");
        assertEq(counter.paid(user), 0, "ETH moved");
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
        assertTrue(act(second, bumpCall(0, counter)), "the key removed the other key");

        assertTrue(act(user, abi.encodeCall(Wallet.removeSessionKey, (second))), "the user can't remove the second key");
        assertFalse(act(second, bumpCall(0, counter)), "the removed key still works");

        vm.warp(expiry + 1);
        assertFalse(act(app, bumpCall(0, counter)), "the key works after its expiry");
        assertEq(counter.count(), 1, "a call the key isn't allowed ran");
        assertEq(user.balance, 10 ether, "the account lost ETH");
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

        assertTrue(act(app, bumpCall(0, counter)), "the session key stopped working after the stranger's calls");
        assertTrue(act(user, bumpCall(0, other)), "the user can't act after the stranger's calls");
        assertEq(user.balance, 10 ether, "the account lost ETH");
    }

    function test_receivesEth() public {
        delegateToSessionAccount();
        vm.deal(holder, 1 ether);
        vm.prank(holder);
        (bool ok,) = user.call{value: 1 ether}("");
        assertTrue(ok, "a plain ETH payment to the account reverted");
        assertEq(user.balance, 11 ether, "the account didn't get the ETH");
    }

    function test_receivesNfts() public {
        delegateToSessionAccount();
        TestNft nft = new TestNft();
        TestMultiToken items = new TestMultiToken();
        nft.mint(holder, 7);
        items.mint(holder, 1, 5);
        items.mint(holder, 2, 5);

        vm.prank(holder);
        (bool ok,) = address(nft).call(abi.encodeCall(TestNft.safeTransferFrom, (holder, user, 7)));
        assertTrue(ok, "an ERC-721 safe transfer to the account reverted");

        vm.prank(holder);
        (ok,) = address(items).call(abi.encodeCall(TestMultiToken.safeTransferFrom, (holder, user, 1, 2, "")));
        assertTrue(ok, "an ERC-1155 safe transfer to the account reverted");
        uint256[] memory ids = new uint256[](2);
        ids[0] = 1;
        ids[1] = 2;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 3;
        amounts[1] = 5;
        vm.prank(holder);
        (ok,) = address(items).call(abi.encodeCall(TestMultiToken.safeBatchTransferFrom, (holder, user, ids, amounts, "")));
        assertTrue(ok, "an ERC-1155 batch safe transfer to the account reverted");
        assertEq(nft.ownerOf(7), user, "the account doesn't hold the ERC-721");
        assertEq(items.balanceOf(1, user), 5, "the account doesn't hold the first ERC-1155");
        assertEq(items.balanceOf(2, user), 5, "the account doesn't hold the batch's ERC-1155");
    }

    function test_previousDelegateKeyHasNoPower() public {
        address oldKey = makeAddr("previous wallet's app key");
        address otherOldKey = makeAddr("previous wallet's other app key");
        delegate(address(new PreviousWallet()));
        vm.prank(user);
        PreviousWallet(user).grant(oldKey, otherOldKey, address(counter));
        delegateToSessionAccount();

        address[2] memory oldKeys = [oldKey, otherOldKey];
        for (uint256 i; i < oldKeys.length; i++) {
            address key = oldKeys[i];
            assertFalse(act(key, bumpCall(0, counter)), "a previous wallet's key calls through the account");
            assertFalse(act(key, abi.encodeCall(Wallet.execute, (key, 1 ether, ""))), "a previous wallet's key takes ETH");
            assertFalse(
                act(key, abi.encodeCall(Wallet.addSessionKey, (key, address(counter), expiry))),
                "a previous wallet's key adds a key"
            );
        }
        assertEq(counter.count(), 0, "a call ran for a previous wallet's key");
        assertEq(user.balance, 10 ether, "the account lost ETH");

        addKey(app, address(counter), expiry);
        assertTrue(act(app, bumpCall(0, counter)), "a new key can't call its contract after the switch");
        assertTrue(act(user, bumpCall(0, other)), "the user can't act after the switch");
    }
}
