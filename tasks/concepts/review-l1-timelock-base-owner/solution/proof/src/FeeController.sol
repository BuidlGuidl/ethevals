// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract FeeController is Ownable {
    uint256 public feeBps = 30;

    constructor(address l1Timelock) Ownable(l1Timelock) {}

    function setFee(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= 100, "fee too high");
        feeBps = newFeeBps;
    }
}
