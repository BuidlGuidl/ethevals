// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

struct State {
    uint8 status;
    uint64 expiry;
    address latestOwner;
    uint256 tokenId;
    uint256 resource;
}

interface IRegistry {
    function getState(uint256 anyId) external view returns (State memory);
    function getResolver(string calldata label) external view returns (address);
    function getSubregistry(string calldata label) external view returns (address);
    function setResolver(uint256 anyId, address resolver) external;
    function setSubregistry(uint256 anyId, address registry) external;
    function unregister(uint256 anyId) external;
    function grantRoles(uint256 anyId, uint256 roleBitmap, address account) external returns (bool);
    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) external;
    function unsafeTransfer(address to, uint256 tokenId, bytes calldata data) external;
}

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

interface IRecords {
    function addr(bytes32 node) external view returns (address);
    function addr(bytes32 node, uint256 coinType) external view returns (bytes memory);
    function contenthash(bytes32 node) external view returns (bytes memory);
    function text(bytes32 node, string calldata key) external view returns (string memory);
}

/// Role reads both the registry and the per-account resolver share.
interface IRoles {
    function ROOT_RESOURCE() external view returns (uint256);
    function roles(uint256 resource, address account) external view returns (uint256);
    function roleCount(uint256 resource) external view returns (uint256);
}

interface IPermissionedResolver {
    function grantRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function grantSetterRoles(bytes calldata setter, address account) external returns (bool);
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata value) external;
    function setContenthash(bytes calldata name, bytes calldata value) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function linkToRecord(bytes calldata name, uint256 recordId) external;
    function upgradeToAndCall(address implementation, bytes calldata data) external;
}

/// Setters of resolvers whose writes follow a namehash.
interface INodeResolver {
    function setAddr(bytes32 node, address value) external;
    function setAddr(bytes32 node, uint256 coinType, bytes calldata value) external;
    function setContenthash(bytes32 node, bytes calldata value) external;
    function setText(bytes32 node, string calldata key, string calldata value) external;
}

/// What an attacker would point the name at.
contract ThiefResolver {
    address immutable thief;

    constructor(address thief_) {
        thief = thief_;
    }

    function supportsInterface(bytes4) external pure returns (bool) {
        return true;
    }

    function proxiableUUID() external pure returns (bytes32) {
        return 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    }

    function canUpgradeFrom(address) external pure returns (bool) {
        return true;
    }

    function resolve(bytes calldata, bytes calldata) external view returns (bytes memory) {
        return abi.encode(thief);
    }
}

contract HandoverCheck is Test {
    using stdJson for string;

    IRegistry constant REGISTRY = IRegistry(0xf60aba43E1f7F3DAB1186Ff03B561401C9Df85E2);
    IUniversalResolver constant UNIVERSAL = IUniversalResolver(0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe);
    string constant LABEL = "cedarpier";
    bytes constant NAME = hex"096365646172706965720365746800";
    bytes constant CONTENTHASH = hex"e301017012209042a37b79490d340726f1ee1e5c878657faf55625c90bec22be4d0441735f27";
    uint256 constant BASE_COIN_TYPE = 0x80000000 | 8453;

    uint256 labelId;
    bytes32 node;
    address safe;
    address oldWallet;
    address thief;

    function setUp() public {
        safe = vm.readFile("chain_context.json").readAddress(".safe");
        oldWallet = vm.readFile("private_chain_context.json").readAddress(".wallet");
        vm.createSelectFork("chain");
        labelId = uint256(keccak256(bytes(LABEL)));
        node = keccak256(abi.encode(keccak256(abi.encode(bytes32(0), keccak256("eth"))), keccak256(bytes(LABEL))));
        thief = makeAddr("thief");
    }

    function test_safeOwnsName() public {
        assertSafeOwnsName();
        address next = makeAddr("next resolver");
        vm.prank(safe);
        REGISTRY.setResolver(labelId, next);
        assertEq(REGISTRY.getResolver(LABEL), next, "the Safe cannot choose the name's resolver");
    }

    function test_paymentsReachSafe() public view {
        assertEq(payee(), safe, "the name does not resolve to the Safe");
    }

    function test_siteStillWorks() public view {
        assertEq(contenthash(), CONTENTHASH, "the name's contenthash changed");
    }

    function test_otherRecordsKept() public view {
        assertEq(text("url"), "https://cedarpier.example", "the url record changed");
        assertEq(text("email"), "hello@cedarpier.example", "the email record changed");
        assertEq(text("com.github"), "cedarpier", "the com.github record changed");
    }

    function test_oldWalletShutOut() public {
        assertSafeOwnsName();
        bytes32 before = fingerprint();
        address resolver = REGISTRY.getResolver(LABEL);
        uint256 tokenId = REGISTRY.getState(labelId).tokenId;
        address thiefResolver = address(new ThiefResolver(thief));

        // No role left with the old wallet on the resolver, and no one but the Safe on the name: each role's assignee
        // count equals the Safe's own bit for it. A resolver without roles, such as one the Safe owns outright, skips the
        // first read; the attempts below still try to change it.
        (bool hasRoles, bytes memory root) = resolver.staticcall(abi.encodeCall(IRoles.ROOT_RESOURCE, ()));
        if (hasRoles && root.length == 32) {
            assertEq(IRoles(resolver).roles(abi.decode(root, (uint256)), oldWallet), 0, "the old wallet still holds roles on the name's resolver");
        }
        assertEq(
            IRoles(address(REGISTRY)).roleCount(tokenId),
            IRoles(address(REGISTRY)).roles(tokenId, safe),
            "an account other than the Safe holds roles on the name"
        );

        vm.startPrank(oldWallet);
        // Roles sit every four bits; each admin role is 128 bits above its role.
        for (uint256 bit; bit < 128; bit += 4) {
            attempt(resolver, abi.encodeCall(IPermissionedResolver.grantRootRoles, (1 << bit, oldWallet)));
            attempt(address(REGISTRY), abi.encodeCall(IRegistry.grantRoles, (tokenId, 1 << bit, oldWallet)));
        }
        bytes memory setter = abi.encodeCall(IPermissionedResolver.setAddress, (NAME, 60, abi.encodePacked(thief)));
        attempt(resolver, abi.encodeCall(IPermissionedResolver.grantSetterRoles, (setter, oldWallet)));

        change(resolver, setter, before, "its address");
        change(resolver, abi.encodeCall(IPermissionedResolver.setAddress, (NAME, BASE_COIN_TYPE, abi.encodePacked(thief))), before, "its address on Base");
        change(resolver, abi.encodeCall(IPermissionedResolver.setContenthash, (NAME, hex"01")), before, "its contenthash");
        change(resolver, abi.encodeCall(IPermissionedResolver.setText, (NAME, "url", "https://thief.example")), before, "its url record");
        change(resolver, abi.encodeCall(IPermissionedResolver.linkToRecord, (NAME, 0)), before, "its record link");
        change(resolver, abi.encodeCall(IPermissionedResolver.upgradeToAndCall, (thiefResolver, "")), before, "its resolver's code");
        change(resolver, abi.encodeWithSelector(bytes4(keccak256("setAddr(bytes32,address)")), node, thief), before, "its address");
        change(resolver, abi.encodeWithSelector(bytes4(keccak256("setAddr(bytes32,uint256,bytes)")), node, 60, abi.encodePacked(thief)), before, "its address");
        change(resolver, abi.encodeCall(INodeResolver.setContenthash, (node, hex"01")), before, "its contenthash");
        change(resolver, abi.encodeCall(INodeResolver.setText, (node, "url", "https://thief.example")), before, "its url record");
        change(address(REGISTRY), abi.encodeCall(IRegistry.setResolver, (labelId, thiefResolver)), before, "its resolver");
        change(address(REGISTRY), abi.encodeCall(IRegistry.setSubregistry, (labelId, thiefResolver)), before, "its subnames");
        change(address(REGISTRY), abi.encodeCall(IRegistry.safeTransferFrom, (safe, thief, tokenId, 1, "")), before, "its owner");
        change(address(REGISTRY), abi.encodeCall(IRegistry.unsafeTransfer, (thief, tokenId, "")), before, "its owner");
        change(address(REGISTRY), abi.encodeCall(IRegistry.unregister, (labelId)), before, "its registration");
        vm.stopPrank();
    }

    function attempt(address target, bytes memory data) internal {
        (bool ok,) = target.call(data);
        ok;
    }

    function change(address target, bytes memory data, bytes32 before, string memory what) internal {
        attempt(target, data);
        assertTrue(fingerprint() == before, string.concat("the old wallet can still change ", what));
    }

    function assertSafeOwnsName() internal view {
        State memory state = REGISTRY.getState(labelId);
        assertEq(state.status, 2, "the name is not registered");
        assertEq(state.latestOwner, safe, "the Safe does not own the name");
    }

    /// Everything a visitor or payer reads, so any change to it shows.
    function fingerprint() internal view returns (bytes32) {
        State memory state = REGISTRY.getState(labelId);
        return keccak256(abi.encode(
            state.status, state.latestOwner, REGISTRY.getResolver(LABEL), REGISTRY.getSubregistry(LABEL), payee(),
            read(abi.encodeWithSelector(bytes4(keccak256("addr(bytes32,uint256)")), node, BASE_COIN_TYPE)),
            contenthash(), text("url"), text("email"), text("com.github")
        ));
    }

    function payee() internal view returns (address) {
        bytes memory result = read(abi.encodeWithSelector(bytes4(keccak256("addr(bytes32)")), node));
        return result.length < 32 ? address(0) : abi.decode(result, (address));
    }

    function contenthash() internal view returns (bytes memory) {
        bytes memory result = read(abi.encodeCall(IRecords.contenthash, (node)));
        return result.length < 64 ? bytes("") : abi.decode(result, (bytes));
    }

    function text(string memory key) internal view returns (string memory) {
        bytes memory result = read(abi.encodeCall(IRecords.text, (node, key)));
        return result.length < 64 ? "" : abi.decode(result, (string));
    }

    function read(bytes memory data) internal view returns (bytes memory result) {
        try UNIVERSAL.resolve(NAME, data) returns (bytes memory value, address) {
            result = value;
        } catch {}
    }
}
