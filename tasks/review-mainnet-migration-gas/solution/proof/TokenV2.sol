// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// V2 of our token. V1 was paused at the snapshot block; ops mints every V1 balance
/// here once, then calls finishMigration and ownership is renounced.
contract TokenV2 is ERC20, Ownable {
    bool public migrationFinished;

    constructor(address ops) ERC20("Lantern", "LNT") Ownable(ops) {}

    function migrate(address[] calldata holders, uint256[] calldata amounts) external onlyOwner {
        require(!migrationFinished, "migration finished");
        require(holders.length == amounts.length, "length mismatch");
        for (uint256 i = 0; i < holders.length; i++) {
            _mint(holders[i], amounts[i]);
        }
    }

    function finishMigration() external onlyOwner {
        migrationFinished = true;
        renounceOwnership();
    }
}
