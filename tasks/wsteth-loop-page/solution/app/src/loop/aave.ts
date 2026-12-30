import { type Address, parseAbi } from 'viem'
import { mainnet } from 'wagmi/chains'

// Aave v3's core market on Ethereum, Uniswap v3's wstETH/WETH 0.01% pool and its router and quoter.
export const LOOP_CHAIN_ID = mainnet.id
export const AAVE_POOL: Address = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2'
export const AAVE_ORACLE: Address = '0x54586bE62E3c3580375aE3723C145253060Ca0C2'
export const WSTETH: Address = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'
export const WETH: Address = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
export const AWSTETH: Address = '0x0B925eD163218f6662a35e0f0371Ac234f9E9371'
export const AWETH: Address = '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8'
export const DEBT_WETH: Address = '0xeA51d7853EEFb32b6ee06b1C12E6dcCA88Be0fFE'
export const UNISWAP_ROUTER: Address = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45'
export const UNISWAP_QUOTER: Address = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e'
export const POOL_FEE = 100
export const SLIPPAGE_BPS = 50n
export const VARIABLE_RATE = 2n

export const poolAbi = parseAbi([
  'struct ReserveData { uint256 configuration; uint128 liquidityIndex; uint128 currentLiquidityRate; uint128 variableBorrowIndex; uint128 currentVariableBorrowRate; uint128 currentStableBorrowRate; uint40 lastUpdateTimestamp; uint16 id; address aTokenAddress; address stableDebtTokenAddress; address variableDebtTokenAddress; address interestRateStrategyAddress; uint128 accruedToTreasury; uint128 unbacked; uint128 isolationModeTotalDebt; }',
  'function getReserveData(address asset) view returns (ReserveData)',
  'function getReserveNormalizedIncome(address asset) view returns (uint256)',
  'function getUserAccountData(address user) view returns (uint256 totalCollateralBase, uint256 totalDebtBase, uint256 availableBorrowsBase, uint256 currentLiquidationThreshold, uint256 ltv, uint256 healthFactor)',
  'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function borrow(address asset, uint256 amount, uint256 interestRateMode, uint16 referralCode, address onBehalfOf)',
  'error SupplyCapExceeded()',
  'error BorrowCapExceeded()',
  'error ReserveFrozen()',
  'error ReservePaused()',
  'error CollateralCannotCoverNewBorrow()',
  'error HealthFactorLowerThanLiquidationThreshold()',
])

export const poolErrorMessages: Record<string, string> = {
  SupplyCapExceeded: "Aave's wstETH supply cap is full.",
  BorrowCapExceeded: "Aave's WETH borrow cap is full.",
  ReserveFrozen: 'This Aave market is frozen.',
  ReservePaused: 'This Aave market is paused.',
  CollateralCannotCoverNewBorrow: 'Your collateral does not cover this borrow.',
  HealthFactorLowerThanLiquidationThreshold: 'This borrow would put your position at risk of liquidation.',
  TooLittleReceived: 'The swap price moved too far. Try again.',
}

export const oracleAbi = parseAbi(['function getAssetPrice(address asset) view returns (uint256)'])

export const erc20Abi = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
])

// The quoter changes no state; declaring it view lets the page read it with eth_call.
export const quoterAbi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
])

export const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'error TooLittleReceived()',
])

export type ReserveStatus = {
  active: boolean
  frozen: boolean
  paused: boolean
  borrowingEnabled: boolean
  /** Loan to value in basis points. */
  ltv: bigint
  /** Caps in base units, or null when uncapped. */
  supplyCap: bigint | null
  borrowCap: bigint | null
}

const RAY = 10n ** 27n

// Bit layout from Aave v3 ReserveConfiguration.sol.
export function decodeReserveConfiguration(configuration: bigint): ReserveStatus {
  const bit = (i: bigint) => ((configuration >> i) & 1n) === 1n
  const decimals = (configuration >> 48n) & 0xffn
  const cap = (from: bigint) => {
    const whole = (configuration >> from) & ((1n << 36n) - 1n)
    return whole === 0n ? null : whole * 10n ** decimals
  }
  return {
    ltv: configuration & 0xffffn,
    active: bit(56n),
    frozen: bit(57n),
    borrowingEnabled: bit(58n),
    paused: bit(60n),
    borrowCap: cap(80n),
    supplyCap: cap(116n),
  }
}

/** Total supplied as Aave counts it against the supply cap. */
export function totalSuppliedForCap(aTokenTotalSupply: bigint, accruedToTreasury: bigint, normalizedIncome: bigint): bigint {
  return aTokenTotalSupply + (accruedToTreasury * normalizedIncome) / RAY
}

export function room(cap: bigint | null, used: bigint): bigint | null {
  return cap === null ? null : cap > used ? cap - used : 0n
}
