// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { BondingCurveToken } from "./BondingCurveToken.sol";

/**
 * @title TokenFactory
 * @notice Launchpad that deploys BondingCurveToken instances on a shared linear curve.
 */
contract TokenFactory {
    /// @notice Starting price: 0.0001 ETH per token.
    uint256 public constant BASE_PRICE = 0.0001 ether;
    /// @notice Price increase (wei) per whole token minted: +0.00000001 ETH per token,
    ///         so the price doubles after 10,000 tokens and is 11x base at 100,000.
    uint256 public constant SLOPE = 0.00000001 ether;
    /// @notice 1% of every trade goes to the token creator.
    uint256 public constant CREATOR_FEE_BPS = 100;

    uint256 public constant MAX_NAME_LENGTH = 32;
    uint256 public constant MAX_SYMBOL_LENGTH = 10;

    address[] private tokens;
    /// @notice Registry of tokens launched here (zero for anything else). Front-ends must check this
    ///         before trading, since anyone can deploy a lookalike BondingCurveToken elsewhere.
    mapping(address token => address creator) public creatorOf;

    event TokenCreated(address indexed token, address indexed creator, string name, string symbol);

    error InvalidName();
    error InvalidSymbol();

    function createToken(string calldata name, string calldata symbol) external returns (address token) {
        if (bytes(name).length == 0 || bytes(name).length > MAX_NAME_LENGTH) revert InvalidName();
        if (bytes(symbol).length == 0 || bytes(symbol).length > MAX_SYMBOL_LENGTH) revert InvalidSymbol();

        token = address(new BondingCurveToken(name, symbol, msg.sender, BASE_PRICE, SLOPE, CREATOR_FEE_BPS));
        tokens.push(token);
        creatorOf[token] = msg.sender;

        emit TokenCreated(token, msg.sender, name, symbol);
    }

    function getTokens() external view returns (address[] memory) {
        return tokens;
    }

    function getTokensCount() external view returns (uint256) {
        return tokens.length;
    }

    /// @notice Paginated snapshot of token stats, so the explore page needs a single RPC call.
    function getTokenInfos(uint256 offset, uint256 limit)
        external
        view
        returns (BondingCurveToken.TokenInfo[] memory infos)
    {
        uint256 total = tokens.length;
        if (offset >= total) return infos;
        uint256 end = limit > total - offset ? total : offset + limit;
        infos = new BondingCurveToken.TokenInfo[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            infos[i - offset] = BondingCurveToken(payable(tokens[i])).getTokenInfo();
        }
    }
}
