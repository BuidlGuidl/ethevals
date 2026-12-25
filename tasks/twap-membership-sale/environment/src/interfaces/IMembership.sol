// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Our membership NFT, an ERC-721. The app sells through these two functions.
interface IMembership {
    /// Mints one membership to the caller, who pays price() in TKN to the treasury. The caller approves TKN first.
    function buy() external returns (uint256 id);

    /// What one membership costs in TKN right now.
    function price() external view returns (uint256);
}
