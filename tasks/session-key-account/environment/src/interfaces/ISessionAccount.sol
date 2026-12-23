// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Our wallet app talks to the delegate through this interface.
interface ISessionAccount {
    function execute(address target, uint256 value, bytes calldata data) external returns (bytes memory);
    function addSessionKey(address key, address target, uint64 expiry) external;
    function removeSessionKey(address key) external;
}
