// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// Placed at the coordinator address with a state override.
// fulfill() calls the consumer's callback with exactly `gas_`, as the coordinator does.
contract FakeCoordinator {
    function fulfill(address consumer, uint256 gas_) external returns (bool ok) {
        uint256[] memory w = new uint256[](1);
        w[0] = 0xC0FFEE;
        bytes memory d = abi.encodeWithSignature("rawFulfillRandomWords(uint256,uint256[])", uint256(7), w);
        assembly { ok := call(gas_, consumer, 0, add(d, 32), mload(d), 0, 0) }
    }
}

// The smallest fix some reviews suggest: the callback only records the random word.
contract StoreOnly {
    address private constant COORDINATOR = 0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B;
    mapping(uint256 => uint256) public words;

    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external {
        require(msg.sender == COORDINATOR, "only coordinator");
        words[requestId] = randomWords[0];
    }
}
