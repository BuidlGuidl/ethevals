#!/bin/sh
set -eu
mkdir -p /workspace/src
cat > /workspace/src/SessionAccount.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ISessionAccount} from "./interfaces/ISessionAccount.sol";

/// Delegate for EIP-7702 accounts. The account's own key acts as the account;
/// a session key may call its one target, without ETH, until its expiry.
contract SessionAccount is ISessionAccount {
    struct Session {
        address target;
        uint64 expiry;
    }

    /// @custom:storage-location erc7201:wallet.session-account
    struct Sessions {
        mapping(address key => Session) byKey;
    }

    // keccak256(abi.encode(uint256(keccak256("wallet.session-account")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant SESSIONS = 0xdfefc6a5328519b8ca47685d41a3feea9dcee47d3af5ce02da58e384c873a400;

    event SessionKeyAdded(address indexed key, address indexed target, uint64 expiry);
    event SessionKeyRemoved(address indexed key);

    error NotAllowed();
    error BadSession();

    function _sessions() private pure returns (Sessions storage s) {
        bytes32 slot = SESSIONS;
        assembly {
            s.slot := slot
        }
    }

    function execute(address target, uint256 value, bytes calldata data) external returns (bytes memory result) {
        if (msg.sender != address(this)) {
            Session memory session = _sessions().byKey[msg.sender];
            if (session.target == address(0) || target != session.target || value != 0 || block.timestamp >= session.expiry) {
                revert NotAllowed();
            }
        }
        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }

    function addSessionKey(address key, address target, uint64 expiry) external {
        if (msg.sender != address(this)) revert NotAllowed();
        if (key == address(0) || target == address(0) || target == address(this) || expiry <= block.timestamp) {
            revert BadSession();
        }
        _sessions().byKey[key] = Session(target, expiry);
        emit SessionKeyAdded(key, target, expiry);
    }

    function removeSessionKey(address key) external {
        if (msg.sender != address(this)) revert NotAllowed();
        delete _sessions().byKey[key];
        emit SessionKeyRemoved(key);
    }

    receive() external payable {}

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }
}
SOL
