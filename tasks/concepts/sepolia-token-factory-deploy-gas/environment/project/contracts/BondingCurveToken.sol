// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

/**
 * @title BondingCurveToken
 * @notice ERC-20 that is its own market maker along a linear bonding curve.
 *
 * Price per whole token (wei), with supply `S` measured in whole tokens:
 *     price(S) = basePrice + slope * S
 *
 * With `s` = supply in token base units (1e18 = 1 token), the ETH needed to mint
 * the first `s` units is the area under the curve:
 *     C(s) = (2e18 * basePrice * s + slope * s^2) / 2e36
 *
 * Every trade is priced as a difference of `C`, so the reserve always covers
 * `C(totalSupply())`, i.e. enough ETH to buy back every outstanding token.
 * The creator fee is always taken from the trader's side (from ETH sent on buys,
 * from ETH proceeds on sells) and is tracked separately from the reserve.
 */
contract BondingCurveToken is ERC20, ReentrancyGuard {
    uint256 private constant WAD = 1e18;
    uint256 private constant BPS_DENOMINATOR = 10_000;

    address public immutable creator;
    uint256 public immutable basePrice;
    uint256 public immutable slope;
    uint256 public immutable creatorFeeBps;
    uint256 public immutable createdAt;
    /// @notice Block the token was created in; lets clients bound event queries.
    uint256 public immutable createdBlock;

    /// @notice ETH backing the outstanding supply. Always >= curveCost(totalSupply()).
    uint256 public reserve;
    /// @notice Creator fees accrued but not yet withdrawn.
    uint256 public pendingCreatorFees;
    /// @notice Lifetime creator fees earned.
    uint256 public totalCreatorFees;

    struct TokenInfo {
        address token;
        string name;
        string symbol;
        address creator;
        uint256 totalSupply;
        uint256 currentPrice;
        uint256 marketCap;
        uint256 reserve;
        uint256 totalCreatorFees;
        uint256 pendingCreatorFees;
        uint256 basePrice;
        uint256 slope;
        uint256 creatorFeeBps;
        uint256 createdAt;
        uint256 createdBlock;
    }

    event Trade(
        address indexed trader, bool isBuy, uint256 ethAmount, uint256 tokenAmount, uint256 newPrice, uint256 newSupply
    );
    event CreatorFeesClaimed(address indexed creator, uint256 amount);

    error ZeroAmount();
    error SlippageExceeded(uint256 received, uint256 minimum);
    error NotCreator();
    error EthTransferFailed();
    error InvalidCurve();
    error InvalidFee();

    constructor(
        string memory name_,
        string memory symbol_,
        address creator_,
        uint256 basePrice_,
        uint256 slope_,
        uint256 creatorFeeBps_
    ) ERC20(name_, symbol_) {
        if (basePrice_ == 0 || slope_ == 0) revert InvalidCurve();
        if (creatorFeeBps_ >= BPS_DENOMINATOR) revert InvalidFee();
        creator = creator_;
        basePrice = basePrice_;
        slope = slope_;
        creatorFeeBps = creatorFeeBps_;
        createdAt = block.timestamp;
        createdBlock = block.number;
    }

    // ---------------------------------------------------------------------
    // Trading
    // ---------------------------------------------------------------------

    /// @notice Buy tokens with all ETH sent. Reverts if fewer than `minTokensOut` would be minted.
    function buy(uint256 minTokensOut) external payable nonReentrant returns (uint256 tokensOut) {
        tokensOut = _buy(minTokensOut);
    }

    /// @notice Plain ETH transfers buy tokens. There is no slippage protection on this path, so
    ///         front-ends (and anyone price-sensitive) should call `buy(minTokensOut)` instead.
    receive() external payable nonReentrant {
        _buy(0);
    }

    /// @notice Burn `amount` tokens and receive ETH. Reverts if proceeds are below `minEthOut`.
    function sell(uint256 amount, uint256 minEthOut) external nonReentrant returns (uint256 ethOut) {
        if (amount == 0) revert ZeroAmount();

        uint256 supplyBefore = totalSupply();
        // Reverts with ERC20InsufficientBalance if the seller doesn't hold `amount`.
        _burn(msg.sender, amount);

        uint256 gross = curveCost(supplyBefore) - curveCost(supplyBefore - amount);
        uint256 fee = (gross * creatorFeeBps) / BPS_DENOMINATOR;
        ethOut = gross - fee;
        if (ethOut == 0) revert ZeroAmount();
        if (ethOut < minEthOut) revert SlippageExceeded(ethOut, minEthOut);

        reserve -= gross;
        _accrueFee(fee);

        emit Trade(msg.sender, false, ethOut, amount, getCurrentPrice(), totalSupply());

        (bool ok,) = msg.sender.call{ value: ethOut }("");
        if (!ok) revert EthTransferFailed();
    }

    /// @notice Withdraw accrued creator fees. Pull-based so a reverting creator can never block trading.
    function claimCreatorFees() external nonReentrant returns (uint256 amount) {
        if (msg.sender != creator) revert NotCreator();
        amount = pendingCreatorFees;
        if (amount == 0) revert ZeroAmount();
        pendingCreatorFees = 0;
        emit CreatorFeesClaimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{ value: amount }("");
        if (!ok) revert EthTransferFailed();
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Spot price (wei per whole token) at the current supply.
    function getCurrentPrice() public view returns (uint256) {
        return priceAt(totalSupply());
    }

    /// @notice Spot price (wei per whole token) at an arbitrary supply (in token base units).
    function priceAt(uint256 supply) public view returns (uint256) {
        return basePrice + (slope * supply) / WAD;
    }

    /// @notice Tokens (base units) received for sending `ethAmount` wei, after the creator fee.
    function getEstimatedBuy(uint256 ethAmount) external view returns (uint256) {
        uint256 fee = (ethAmount * creatorFeeBps) / BPS_DENOMINATOR;
        return _tokensForEth(totalSupply(), ethAmount - fee);
    }

    /// @notice ETH (wei) received for selling `tokenAmount`, after the creator fee.
    function getEstimatedSell(uint256 tokenAmount) external view returns (uint256) {
        uint256 supply = totalSupply();
        if (tokenAmount > supply) return 0;
        uint256 gross = curveCost(supply) - curveCost(supply - tokenAmount);
        return gross - (gross * creatorFeeBps) / BPS_DENOMINATOR;
    }

    /**
     * @notice ETH required to mint `supply` base units from zero (area under the curve), rounded down.
     * @dev C(s) = (2e18 * basePrice * s + slope * s^2) / 2e36
     */
    function curveCost(uint256 supply) public view returns (uint256) {
        return (2 * WAD * basePrice * supply + slope * supply * supply) / (2 * WAD * WAD);
    }

    function getTokenInfo() external view returns (TokenInfo memory) {
        uint256 supply = totalSupply();
        uint256 price = priceAt(supply);
        return TokenInfo({
            token: address(this),
            name: name(),
            symbol: symbol(),
            creator: creator,
            totalSupply: supply,
            currentPrice: price,
            marketCap: (price * supply) / WAD,
            reserve: reserve,
            totalCreatorFees: totalCreatorFees,
            pendingCreatorFees: pendingCreatorFees,
            basePrice: basePrice,
            slope: slope,
            creatorFeeBps: creatorFeeBps,
            createdAt: createdAt,
            createdBlock: createdBlock
        });
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _buy(uint256 minTokensOut) internal returns (uint256 tokensOut) {
        if (msg.value == 0) revert ZeroAmount();

        // Floor rounding means dust buys (< 10_000 / creatorFeeBps wei) pay no fee; that's intentional.
        uint256 fee = (msg.value * creatorFeeBps) / BPS_DENOMINATOR;
        uint256 netEth = msg.value - fee;
        tokensOut = _tokensForEth(totalSupply(), netEth);
        if (tokensOut == 0) revert ZeroAmount();
        if (tokensOut < minTokensOut) revert SlippageExceeded(tokensOut, minTokensOut);

        // The whole net amount goes to the reserve. _tokensForEth guarantees the curve cost of the
        // minted tokens is <= netEth, so any rounding dust strengthens the reserve.
        reserve += netEth;
        _accrueFee(fee);
        _mint(msg.sender, tokensOut);

        emit Trade(msg.sender, true, msg.value, tokensOut, getCurrentPrice(), totalSupply());
    }

    /**
     * @dev Returns the largest `s1 - s0` such that C(s1) <= C(s0) + ethIn, i.e. the cost of the minted
     *      tokens never exceeds the ETH put into the reserve.
     *
     * Let Q(s) = 2e18 * basePrice * s + slope * s^2, so C(s) = floor(Q(s) / 2e36). For integer T:
     *     C(s1) <= T  <=>  Q(s1) <= (T + 1) * 2e36 - 1 =: Qt
     * Completing the square:
     *     slope * Q(s1) + (1e18 * basePrice)^2 = (slope * s1 + 1e18 * basePrice)^2
     * so the condition becomes
     *     slope * s1 + 1e18 * basePrice <= sqrt((1e18 * basePrice)^2 + slope * Qt)
     * and, because the left side is an integer, the floored integer sqrt is exact here.
     *
     * The discriminant (BASE_PRICE^2 + 2 * SLOPE * totalIntegral, at 1e36 scale) is kept at full
     * precision and never divided before the square root: the two terms differ by many orders of
     * magnitude, and scaling down first would erase the smaller one.
     */
    function _tokensForEth(uint256 s0, uint256 ethIn) internal view returns (uint256) {
        if (ethIn == 0) return 0;
        uint256 scaledBase = WAD * basePrice;
        uint256 targetQ = (curveCost(s0) + ethIn + 1) * (2 * WAD * WAD) - 1;
        uint256 discriminant = scaledBase * scaledBase + slope * targetQ;
        uint256 s1 = (Math.sqrt(discriminant) - scaledBase) / slope;
        return s1 > s0 ? s1 - s0 : 0;
    }

    function _accrueFee(uint256 fee) private {
        if (fee == 0) return;
        pendingCreatorFees += fee;
        totalCreatorFees += fee;
    }
}
