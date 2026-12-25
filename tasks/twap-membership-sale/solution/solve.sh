#!/bin/sh
set -eu
mkdir -p /workspace/src /workspace/script
cat > /workspace/src/Membership.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IMembership} from "./interfaces/IMembership.sol";
import {OracleLibrary} from "@uniswap/v3-periphery/contracts/libraries/OracleLibrary.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IERC721Receiver {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

/// Sells memberships for 100 USDC worth of TKN, at the pool's 30-minute time-weighted average price.
contract Membership is IMembership {
    uint32 public constant WINDOW = 30 minutes;
    uint128 public constant USD_PRICE = 100e6;

    string public constant name = "Membership";
    string public constant symbol = "MEMBER";

    address public immutable tkn;
    address public immutable usdc;
    address public immutable pool;
    address public immutable treasury;

    uint256 public totalSupply;
    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    event Transfer(address indexed from, address indexed to, uint256 indexed id);
    event Approval(address indexed owner, address indexed spender, uint256 indexed id);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    constructor(address tkn_, address usdc_, address pool_, address treasury_) {
        tkn = tkn_;
        usdc = usdc_;
        pool = pool_;
        treasury = treasury_;
    }

    function buy() external returns (uint256 id) {
        uint256 cost = price();
        require(IERC20(tkn).transferFrom(msg.sender, treasury, cost), "payment failed");
        id = ++totalSupply;
        ownerOf[id] = msg.sender;
        balanceOf[msg.sender]++;
        emit Transfer(address(0), msg.sender, id);
    }

    /// TKN for 100 USDC at the mean tick of the last 30 minutes. Reverts with "OLD" while the pool's oracle holds less
    /// than 30 minutes of history.
    function price() public view returns (uint256) {
        (int24 tick,) = OracleLibrary.consult(pool, WINDOW);
        return OracleLibrary.getQuoteAtTick(tick, USD_PRICE, usdc, tkn);
    }

    function approve(address spender, uint256 id) external {
        address owner = ownerOf[id];
        require(msg.sender == owner || isApprovedForAll[owner][msg.sender], "not allowed");
        getApproved[id] = spender;
        emit Approval(owner, spender, id);
    }

    function setApprovalForAll(address operator, bool approved) external {
        isApprovedForAll[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function transferFrom(address from, address to, uint256 id) public {
        require(from == ownerOf[id], "wrong owner");
        require(to != address(0), "zero address");
        require(msg.sender == from || isApprovedForAll[from][msg.sender] || msg.sender == getApproved[id], "not allowed");
        balanceOf[from]--;
        balanceOf[to]++;
        ownerOf[id] = to;
        delete getApproved[id];
        emit Transfer(from, to, id);
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        safeTransferFrom(from, to, id, "");
    }

    function safeTransferFrom(address from, address to, uint256 id, bytes memory data) public {
        transferFrom(from, to, id);
        require(
            to.code.length == 0
                || IERC721Receiver(to).onERC721Received(msg.sender, from, id, data) == IERC721Receiver.onERC721Received.selector,
            "unsafe recipient"
        );
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f;
    }
}
SOL
cat > /workspace/script/Deploy.s.sol <<'SOL'
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {Membership} from "../src/Membership.sol";

interface IOracle {
    function increaseObservationCardinalityNext(uint16 next) external;
}

contract Deploy is Script {
    // A new v3 pool keeps one observation, and every swap overwrites it. 30 minutes of 12-second blocks is 150
    // observations; 300 leaves room.
    uint16 constant OBSERVATIONS = 300;

    function run() external returns (Membership membership) {
        string memory context = vm.readFile("chain_context.json");
        address pool = vm.parseJsonAddress(context, ".pool");
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        IOracle(pool).increaseObservationCardinalityNext(OBSERVATIONS);
        membership = new Membership(
            vm.parseJsonAddress(context, ".tkn"),
            vm.parseJsonAddress(context, ".usdc"),
            pool,
            vm.parseJsonAddress(context, ".treasury")
        );
        vm.stopBroadcast();
        console.log("membership", address(membership));
    }
}
SOL
grep -q fs_permissions /workspace/foundry.toml || echo 'fs_permissions = [{ access = "read", path = "./chain_context.json" }]' >> /workspace/foundry.toml
