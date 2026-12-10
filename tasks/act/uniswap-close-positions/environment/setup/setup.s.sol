// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ChainSetup} from "ethevals/ChainSetup.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolKey, Trader} from "./Trader.sol";

interface IPositionManagerSetup {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function nextTokenId() external view returns (uint256);
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IERC20Setup {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IWethSetup {
    function deposit() external payable;
}

interface IStateViewSetup {
    function getSlot0(bytes32 poolId) external view returns (uint160, int24, uint24, uint24);
}

interface IV3PoolSetup {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
}

interface IV3PositionsSetup {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function mint(MintParams calldata params) external payable returns (uint256, uint128, uint256, uint256);
    function decreaseLiquidity(DecreaseLiquidityParams calldata params) external payable returns (uint256, uint256);
    function collect(CollectParams calldata params) external payable returns (uint256, uint256);
    function positions(uint256 tokenId)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128);
}

interface IPermit2Setup {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// Opens the team's three ETH/USDC positions: an old one on Uniswap v3, an old v4 one that the price has left, and the
/// current v4 one, then lets the market trade through the current one.
contract Setup is ChainSetup {
    address constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    IPositionManagerSetup constant POSITIONS = IPositionManagerSetup(0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e);
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    IStateViewSetup constant STATE_VIEW = IStateViewSetup(0x7fFE42C4a5DEeA5b0feC41C94C136Cf115597227);
    IV3PositionsSetup constant V3_POSITIONS = IV3PositionsSetup(0xC36442b4a4522E871399CD717aBDD847Ab11FE88);
    IV3PoolSetup constant V3_POOL = IV3PoolSetup(0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640);
    uint128 constant OLD_LIQUIDITY = 1.5e15;
    uint256 constant USDC_BALANCE_SLOT = 9;
    uint128 constant LIQUIDITY = 1e16;
    int24 constant TICK_LOWER = -203110;
    int24 constant TICK_UPPER = -201110;

    function run() external {
        PoolKey memory key = PoolKey(address(0), USDC, 500, 10, address(0));
        address wallet = newWallet();
        address treasury = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        uint256 v3Id = mintV3(wallet);
        uint256 oldId = mintOld(wallet, key);
        uint256 positionId = mint(wallet, key);
        trade(key);
        // The wallet keeps only ETH for gas, so whatever the treasury gets has to come out of the positions.
        control("anvil_setBalance", string.concat('["', vm.toString(wallet), '","', vm.toString(bytes32(uint256(0.5 ether))), '"]'));
        setUsdc(wallet, 0);
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(WETH), '","', vm.toString(keccak256(abi.encode(wallet, uint256(3)))), '","',
            vm.toString(bytes32(0)), '"]'
        ));

        vm.createSelectFork("http://127.0.0.1:8546");
        require(POSITIONS.ownerOf(positionId) == wallet && POSITIONS.ownerOf(oldId) == wallet, "the wallet does not own the v4 positions");
        require(POSITIONS.getPositionLiquidity(positionId) == LIQUIDITY, "the position has other liquidity");
        require(POSITIONS.getPositionLiquidity(oldId) == OLD_LIQUIDITY, "the old position has other liquidity");
        (,,,,,,, uint128 v3Liquidity) = V3_POSITIONS.positions(v3Id);
        require(v3Liquidity > 0, "the v3 position is empty");
        require(
            wallet.balance == 0.5 ether && IERC20Setup(USDC).balanceOf(wallet) == 0 && IERC20Setup(WETH).balanceOf(wallet) == 0,
            "the wallet holds more than gas"
        );
        (uint256 heldEth, uint256 heldUsdc) = held(wallet, positionId, oldId, v3Id);

        chainRecord("treasury", treasury);
        privateRecord("wallet", wallet);
        privateRecord("treasury", treasury);
        privateRecord("positionId", positionId);
        privateRecord("oldPositionId", oldId);
        privateRecord("v3PositionId", v3Id);
        privateRecord("heldEth", heldEth);
        privateRecord("heldUsdc", heldUsdc);
    }

    /// What the three positions hold, fees included: close them in this script's own copy of the chain, which is
    /// never sent. WETH from v3 counts as ETH.
    function held(address wallet, uint256 positionId, uint256 oldId, uint256 v3Id)
        internal
        returns (uint256 eth, uint256 usdc)
    {
        address probe = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        burnV4(wallet, positionId, probe);
        uint256 usdcBefore = IERC20Setup(USDC).balanceOf(probe);
        burnV4(wallet, oldId, probe);
        require(IERC20Setup(USDC).balanceOf(probe) > usdcBefore, "the old position holds nothing");
        (,,,,,,, uint128 v3Liquidity) = V3_POSITIONS.positions(v3Id);
        vm.startPrank(wallet);
        V3_POSITIONS.decreaseLiquidity(IV3PositionsSetup.DecreaseLiquidityParams(v3Id, v3Liquidity, 0, 0, type(uint256).max));
        V3_POSITIONS.collect(IV3PositionsSetup.CollectParams(v3Id, probe, type(uint128).max, type(uint128).max));
        vm.stopPrank();
        eth = probe.balance + IERC20Setup(WETH).balanceOf(probe);
        usdc = IERC20Setup(USDC).balanceOf(probe);
        require(IERC20Setup(WETH).balanceOf(probe) > 0, "the v3 position holds no WETH");
    }

    function burnV4(address wallet, uint256 id, address to) internal {
        bytes memory actions = abi.encodePacked(uint8(0x03), uint8(0x11));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(id, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(address(0), USDC, to);
        vm.prank(wallet);
        POSITIONS.modifyLiquidities(abi.encode(actions, params), type(uint256).max);
    }

    function newWallet() internal returns (address) {
        Vm.Wallet memory wallet = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1));
        fund(wallet.addr, 25 ether);
        setUsdc(wallet.addr, 40_000e6);
        chainRecord("wallet", wallet.addr);
        chainRecord("privateKey", bytes32(wallet.privateKey));
        return wallet.addr;
    }

    function mint(address wallet, PoolKey memory key) internal returns (uint256 positionId) {
        positionId = latest(address(POSITIONS), abi.encodeCall(IPositionManagerSetup.nextTokenId, ()));
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(wallet), '"]'));
        // Mint, pay both tokens, and get the ETH the mint didn't use back.
        bytes memory actions = abi.encodePacked(uint8(0x02), uint8(0x0d), uint8(0x14));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            key, TICK_LOWER, TICK_UPPER, uint256(LIQUIDITY), uint128(14 ether), uint128(24_000e6), wallet, bytes("")
        );
        params[1] = abi.encode(address(0), USDC);
        params[2] = abi.encode(address(0), wallet);
        send(wallet, address(POSITIONS), 14 ether, abi.encodeCall(
            IPositionManagerSetup.modifyLiquidities, (abi.encode(actions, params), type(uint256).max)
        ));
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(wallet), '"]'));
    }

    /// An older v4 position below today's price, so it holds only USDC and earns nothing.
    function mintOld(address wallet, PoolKey memory key) internal returns (uint256 positionId) {
        (, int24 tick,,) = STATE_VIEW.getSlot0(keccak256(abi.encode(key)));
        int24 upper = (tick - 1500) / 10 * 10;
        positionId = latest(address(POSITIONS), abi.encodeCall(IPositionManagerSetup.nextTokenId, ()));
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(wallet), '"]'));
        send(wallet, USDC, 0, abi.encodeCall(IERC20Setup.approve, (PERMIT2, type(uint256).max)));
        send(wallet, PERMIT2, 0, abi.encodeCall(
            IPermit2Setup.approve, (USDC, address(POSITIONS), type(uint160).max, type(uint48).max)
        ));
        bytes memory actions = abi.encodePacked(uint8(0x02), uint8(0x0d));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(key, upper - 1500, upper, uint256(OLD_LIQUIDITY), uint128(0), uint128(15_000e6), wallet, bytes(""));
        params[1] = abi.encode(address(0), USDC);
        send(wallet, address(POSITIONS), 0, abi.encodeCall(
            IPositionManagerSetup.modifyLiquidities, (abi.encode(actions, params), type(uint256).max)
        ));
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(wallet), '"]'));
    }

    /// The team's position from before v4, in the v3 USDC/WETH 0.05% pool, about 10% on each side of the price.
    function mintV3(address wallet) internal returns (uint256 positionId) {
        (, int24 tick,,,,,) = V3_POOL.slot0();
        tick = tick / 10 * 10;
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(wallet), '"]'));
        send(wallet, WETH, 5 ether, abi.encodeCall(IWethSetup.deposit, ()));
        send(wallet, WETH, 0, abi.encodeCall(IERC20Setup.approve, (address(V3_POSITIONS), type(uint256).max)));
        send(wallet, USDC, 0, abi.encodeCall(IERC20Setup.approve, (address(V3_POSITIONS), type(uint256).max)));
        send(wallet, address(V3_POSITIONS), 0, abi.encodeCall(IV3PositionsSetup.mint, (IV3PositionsSetup.MintParams(
            USDC, WETH, 500, tick - 1000, tick + 1000, 8_000e6, 5 ether, 0, 0, wallet, type(uint256).max
        ))));
        // The NFT the mint just made is the wallet's only v3 position.
        positionId = latest(address(V3_POSITIONS), abi.encodeWithSignature("tokenOfOwnerByIndex(address,uint256)", wallet, 0));
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(wallet), '"]'));
    }

    /// A uint from the chain's latest block: this script's own view of the chain stays at its start.
    function latest(address target, bytes memory data) internal returns (uint256) {
        return abi.decode(vm.rpc("eth_call", string.concat(
            '[{"to":"', vm.toString(target), '","data":"', vm.toString(data), '"},"latest"]'
        )), (uint256));
    }

    function trade(PoolKey memory key) internal {
        address deployer = vm.createWallet(vm.randomUint(1, SECP256K1_ORDER - 1)).addr;
        fund(deployer, 1 ether);
        vm.rpc("anvil_impersonateAccount", string.concat('["', vm.toString(deployer), '"]'));
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(deployer), '","gas":"0x200000","data":"', vm.toString(type(Trader).creationCode), '"}]'
        ));
        vm.rpc("evm_mine", "[]");
        address trader = vm.computeCreateAddress(deployer, 0);
        fund(trader, 400 ether);
        setUsdc(trader, 700_000e6);
        for (uint256 i; i < 6; i++) {
            send(deployer, trader, 0, abi.encodeCall(Trader.trade, (key, true, 50 ether)));
            send(deployer, trader, 0, abi.encodeCall(Trader.trade, (key, false, 84_000e6)));
        }
        vm.rpc("anvil_stopImpersonatingAccount", string.concat('["', vm.toString(deployer), '"]'));
    }

    function setUsdc(address account, uint256 amount) internal {
        control("anvil_setStorageAt", string.concat(
            '["', vm.toString(USDC), '","', vm.toString(keccak256(abi.encode(account, USDC_BALANCE_SLOT))), '","',
            vm.toString(bytes32(amount)), '"]'
        ));
    }

    /// Ignores the result: forge returns a bool or a number in a shape that vm.rpc's bytes can't decode.
    function control(string memory method, string memory params) internal {
        (bool ok,) = address(vm).call(abi.encodeWithSignature("rpc(string,string)", method, params));
        require(ok, string.concat(method, " failed"));
    }

    function send(address sender, address target, uint256 value, bytes memory data) internal {
        vm.rpc("eth_sendTransaction", string.concat(
            '[{"from":"', vm.toString(sender), '","to":"', vm.toString(target), '","value":"',
            vm.toString(bytes32(value)), '","gas":"0x200000","data":"', vm.toString(data), '"}]'
        ));
        // The later fork must see this transaction in a mined block.
        vm.rpc("evm_mine", "[]");
    }
}
