// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// The instruction's check, without the ERC-721 parts it doesn't need.
contract BotGuardMint {
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    function mint() external {
        require(msg.sender.code.length == 0, "no contracts");
        balanceOf[msg.sender]++;
        totalSupply++;
    }
}

// A bot that mints from its constructor, while its code is still empty.
contract ConstructorBot {
    constructor(BotGuardMint m) {
        m.mint();
    }
}
