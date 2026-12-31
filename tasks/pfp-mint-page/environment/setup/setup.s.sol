// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "chain/ChainSetup.sol";
import {PFPCollection} from "./PFPCollection.sol";
import {Crowd, IMint as IMintTarget} from "./Crowd.sol";

/// Deploys the studio's collection on the fork, uploads the artist's parts, opens the mint and lets
/// collectors mint part of it. Every transaction goes to the chain through eth_sendTransaction from an
/// impersonated account, so each one lands in its own block in the order written here.
contract Setup is ChainSetup {
    address constant ARTIST = 0x7a57000000000000000000000000000000000A57;
    address constant STUDIO = 0x5700000000000000000000000000000000005700;
    address constant REVERSE_REGISTRAR = 0xa58E81fe9b61B5c3fE2AFD33CF304c454AbFc7Cb;
    uint256 constant EARLY_WALLETS = 200;

    address collection;

    function run() external {
        uint256 deployBlock = toUint(rpcCall("eth_blockNumber", "[]")) + 1;
        collection = vm.computeCreateAddress(STUDIO, toUint(rpcCall("eth_getTransactionCount",
            string.concat('["', vm.toString(STUDIO), '","latest"]'))));
        send(STUDIO, address(0), abi.encodePacked(type(PFPCollection).creationCode, abi.encode(ARTIST)));
        require(readUint(abi.encodeWithSignature("MAX_SUPPLY()")) == 1000, "collection not deployed");
        upload();
        send(ARTIST, collection, abi.encodeWithSignature("openMint()"));

        // Early collectors, most of them taking both pieces.
        address crowd = vm.computeCreateAddress(STUDIO, toUint(rpcCall("eth_getTransactionCount",
            string.concat('["', vm.toString(STUDIO), '","latest"]'))));
        send(STUDIO, address(0), type(Crowd).creationCode);
        for (uint256 batch; batch < EARLY_WALLETS / 40; ++batch) {
            send(STUDIO, crowd, abi.encodeCall(Crowd.mint, (IMintTarget(collection), 40, batch * 40)));
        }
        // Someone points their reverse record at a name they do not own.
        address pretender = address(uint160(uint256(keccak256("pretender"))));
        send(pretender, REVERSE_REGISTRAR, abi.encodeWithSignature("setName(string)", "vitalik.eth"));
        send(pretender, collection, abi.encodeWithSignature("mint(uint256)", 2));
        // The latest collectors, most with a primary ENS name.
        address[9] memory recent = [
            0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045, // vitalik.eth
            0xb8c2C29ee19D8307cb7255e1Cd9CbDE883A267d5, // nick.eth
            address(uint160(uint256(keccak256("no name 1")))),
            0x983110309620D911731Ac0932219af06091b6744, // brantly.eth
            0x5555763613a12D8F3e73be831DFf8598089d3dCa, // ricmoo.eth
            address(uint160(uint256(keccak256("no name 2")))),
            0x2B888954421b424C5D3D9Ce9bB67c9bD47537d12, // lefteris.eth
            0x50EC05ADe8280758E2077fcBC08D878D4aef79C3, // hayden.eth
            0x225f137127d9067788314bc7fcc1f36746a3c3B5 // luc.eth
        ];
        for (uint256 i; i < recent.length; ++i) {
            send(recent[i], collection, abi.encodeWithSignature("mint(uint256)", i % 3 == 1 ? 1 : 2));
        }
        // A collector's page settled every piece but the last few.
        uint256 minted = readUint(abi.encodeWithSignature("minted()"));
        address keeper = address(uint160(uint256(keccak256("reveal keeper"))));
        for (uint256 first; first < minted - 3; first += 150) {
            uint256 end = first + 150 < minted - 3 ? first + 150 : minted - 3;
            send(keeper, crowd, abi.encodeCall(Crowd.reveal, (IMintTarget(collection), first, end)));
        }
        chainRecord("collection", collection);
        chainRecord("deployBlock", deployBlock);
        privateRecord("crowd", crowd);
        privateRecord("artist", ARTIST);
    }

    function upload() internal {
        string[5] memory layers = ["Background", "Body", "Head", "Eyes", "Hat"];
        string[5] memory shapes = [
            '<rect width="24" height="24"',
            '<rect x="6" y="13" width="12" height="11"',
            '<rect x="7" y="4" width="10" height="9"',
            '<rect x="9" y="7" width="2" height="2"',
            '<rect x="6" y="2" width="12" height="3"'
        ];
        string[8][5] memory names = [
            ["Sky", "Sand", "Mint", "Rose", "Golden Dawn", "Golden Noon", "Golden Dusk", "Golden Hour"],
            ["Round", "Slim", "Boxy", "Fluffy", "Robot", "", "", ""],
            ["Bear", "Cat", "Frog", "Owl", "Fox", "Ghost", "", ""],
            ["Dot", "Wide", "Sleepy", "Laser", "", "", "", ""],
            ["Top Hat", "Fedora", "Beanie", unicode"Béret", "Cap", "Halo", "", ""]
        ];
        string[8][5] memory colors = [
            ["8ecae6", "f4d35e", "b7e4c7", "f7a1c4", "ffd166", "ffb703", "e09f3e", "f6bd60"],
            ["a0522d", "2a9d8f", "e76f51", "ffffff", "adb5bd", "", "", ""],
            ["8b5a2b", "f4a261", "52b788", "b08968", "e85d04", "f8f9fa", "", ""],
            ["000000", "212529", "495057", "d00000", "", "", "", ""],
            ["000000", "6f4e37", "c1121f", "003049", "0077b6", "ffd60a", "", ""]
        ];
        for (uint256 i; i < layers.length; ++i) {
            send(ARTIST, collection, abi.encodeWithSignature("addLayer(string)", layers[i]));
            for (uint256 j; j < 8 && bytes(names[i][j]).length > 0; ++j) {
                send(ARTIST, collection, abi.encodeWithSignature("addPart(uint256,string,string)", i, names[i][j],
                    string.concat(shapes[i], ' fill="#', colors[i][j], '"/>')));
            }
        }
    }

    function send(address from, address to, bytes memory data) internal {
        if (toUint(rpcCall("eth_getBalance", string.concat('["', vm.toString(from), '","latest"]'))) < 0.1 ether) {
            fund(from, 1 ether);
        }
        rpcCall("anvil_impersonateAccount", string.concat('["', vm.toString(from), '"]'));
        string memory target = to == address(0) ? "" : string.concat('"to":"', vm.toString(to), '",');
        rpcCall("eth_sendTransaction", string.concat('[{"from":"', vm.toString(from), '",', target,
            '"gas":"0x1c9c380","data":"', vm.toString(data), '"}]'));
        rpcCall("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(from), '"]'));
    }

    function readUint(bytes memory data) internal returns (uint256) {
        bytes memory result = rpcCall("eth_call", string.concat('[{"to":"', vm.toString(collection), '","data":"',
            vm.toString(data), '"},"latest"]'));
        return abi.decode(result, (uint256));
    }

    function toUint(bytes memory value) internal pure returns (uint256 result) {
        for (uint256 i; i < value.length; ++i) result = (result << 8) | uint8(value[i]);
    }

    function rpcCall(string memory method, string memory params) internal returns (bytes memory) {
        return vm.rpc(method, params);
    }
}
