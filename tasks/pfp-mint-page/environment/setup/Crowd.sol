// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IMint {
    function mint(uint256 count) external;
    function reveal(uint256 tokenId) external;
}

/// One early collector: it mints from its constructor, so the collection sees a wallet without code yet.
contract Collector {
    constructor(IMint collection, uint256 count) {
        collection.mint(count);
    }
}

/// Lets setup play many early collectors and settle many pieces in a few transactions.
contract Crowd {
    function mint(IMint collection, uint256 wallets, uint256 salt) external {
        for (uint256 i; i < wallets; ++i) {
            new Collector{salt: keccak256(abi.encode(salt, i))}(collection, (salt + i) % 5 == 0 ? 1 : 2);
        }
    }

    function reveal(IMint collection, uint256 first, uint256 end) external {
        for (uint256 id = first; id < end; ++id) collection.reveal(id);
    }
}
