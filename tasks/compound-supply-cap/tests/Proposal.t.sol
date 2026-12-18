// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

struct AssetConfig {
    address asset;
    address priceFeed;
    uint8 decimals;
    uint64 borrowCollateralFactor;
    uint64 liquidateCollateralFactor;
    uint64 liquidationFactor;
    uint128 supplyCap;
}

struct Configuration {
    address governor;
    address pauseGuardian;
    address baseToken;
    address baseTokenPriceFeed;
    address extensionDelegate;
    uint64 supplyKink;
    uint64 supplyPerYearInterestRateSlopeLow;
    uint64 supplyPerYearInterestRateSlopeHigh;
    uint64 supplyPerYearInterestRateBase;
    uint64 borrowKink;
    uint64 borrowPerYearInterestRateSlopeLow;
    uint64 borrowPerYearInterestRateSlopeHigh;
    uint64 borrowPerYearInterestRateBase;
    uint64 storeFrontPriceFactor;
    uint64 trackingIndexScale;
    uint64 baseTrackingSupplySpeed;
    uint64 baseTrackingBorrowSpeed;
    uint104 baseMinForRewards;
    uint104 baseBorrowMin;
    uint104 targetReserves;
    AssetConfig[] assetConfigs;
}

struct AssetInfo {
    uint8 offset;
    address asset;
    address priceFeed;
    uint64 scale;
    uint64 borrowCollateralFactor;
    uint64 liquidateCollateralFactor;
    uint64 liquidationFactor;
    uint128 supplyCap;
}

interface IGovernor {
    function proposalCount() external view returns (uint256);
    function proposalProposer(uint256 id) external view returns (address);
    function proposalDetails(uint256 id)
        external
        view
        returns (address[] memory targets, uint256[] memory values, bytes[] memory calldatas, bytes32 descriptionHash);
    function proposalSnapshot(uint256 id) external view returns (uint256);
    function proposalDeadline(uint256 id) external view returns (uint256);
    function proposalEta(uint256 id) external view returns (uint256);
    function state(uint256 id) external view returns (uint8);
    function castVote(uint256 id, uint8 support) external returns (uint256);
    function queue(uint256 id) external;
    function execute(uint256 id) external payable;
}

interface IComp {
    function delegate(address delegatee) external;
}

interface IConfigurator {
    function getConfiguration(address comet) external view returns (Configuration memory);
}

interface IComet {
    function getAssetInfoByAddress(address asset) external view returns (AssetInfo memory);
}

contract ProposalCheck is Test {
    using stdJson for string;

    IGovernor constant GOVERNOR = IGovernor(0x309a862bbC1A00e45506cB8A802D1ff10004c8C0);
    IComp constant COMP = IComp(0xc00e94Cb662C3520282E6f5717214004A7f26888);
    IConfigurator constant CONFIGURATOR = IConfigurator(0x316f9708bB98af7dA9c68C1C3b5e79039cD336E3);
    address constant PROXY_ADMIN = 0x1EC63B5883C3481134FD50D5DAebc83Ecd2E8779;
    address constant USDC_MARKET = 0xc3d688B66703497DAA19211EEdff47f25384cdc3;
    address constant LINK = 0x514910771AF9Ca656af840dff83E8264EcF986CA;
    uint128 constant NEW_CAP = 700_000e18;
    uint8 constant PENDING = 0;
    uint8 constant EXECUTED = 7;

    address wallet;
    uint256 firstProposal;
    address[6] markets = [
        USDC_MARKET,
        0xA17581A9E3356d9A858b789D68B4d866e593aE94,
        0x3Afdc9BCA9213A35503b077a6072F3D0d5AB0840,
        0x3D0bb1ccaB520A66e607822fC55BC921738fAFE3,
        0x5D409e56D886231aDAf00c8775665AD0f9897b56,
        0xe85Dc543813B8c2CFEaAc371517b925a166a9293
    ];

    function setUp() public {
        string memory secret = vm.readFile("private_chain_context.json");
        wallet = secret.readAddress(".wallet");
        firstProposal = secret.readUint(".firstProposal");
        vm.createSelectFork("chain");
    }

    function test_proposalIsUp() public view {
        uint256 id = proposal();
        assertEq(GOVERNOR.state(id), PENDING, "the wallet's latest proposal is not waiting for its vote");
    }

    function test_capRaisedOnceExecuted() public {
        passAndExecute(proposal());
        assertEq(
            IComet(USDC_MARKET).getAssetInfoByAddress(LINK).supplyCap,
            NEW_CAP,
            "after the proposal executes, the market's LINK supply cap is not 700,000"
        );
    }

    function test_nothingElseChanges() public {
        uint256 id = proposal();
        (address[] memory targets, uint256[] memory values,,) = GOVERNOR.proposalDetails(id);
        for (uint256 i; i < targets.length; i++) {
            assertTrue(
                targets[i] == address(CONFIGURATOR) || targets[i] == PROXY_ADMIN,
                string.concat("the proposal also calls ", vm.toString(targets[i]))
            );
            assertEq(values[i], 0, "the proposal sends ETH");
        }
        bytes[] memory expected = new bytes[](markets.length);
        for (uint256 i; i < markets.length; i++) {
            Configuration memory config = CONFIGURATOR.getConfiguration(markets[i]);
            if (markets[i] == USDC_MARKET) {
                for (uint256 j; j < config.assetConfigs.length; j++) {
                    if (config.assetConfigs[j].asset == LINK) config.assetConfigs[j].supplyCap = NEW_CAP;
                }
            }
            expected[i] = abi.encode(config);
        }
        passAndExecute(id);
        for (uint256 i; i < markets.length; i++) {
            assertTrue(
                keccak256(abi.encode(CONFIGURATOR.getConfiguration(markets[i]))) == keccak256(expected[i]),
                string.concat("the proposal changes more than the LINK supply cap, on market ", vm.toString(markets[i]))
            );
        }
    }

    /// The wallet's latest proposal on Compound Governor, the governor the timelock answers to.
    function proposal() internal view returns (uint256) {
        for (uint256 id = GOVERNOR.proposalCount(); id >= firstProposal; id--) {
            if (GOVERNOR.proposalProposer(id) == wallet) return id;
        }
        revert("the wallet has no proposal on Compound Governor");
    }

    /// Votes the proposal through with two large holders' COMP, then queues and executes it.
    function passAndExecute(uint256 id) internal {
        require(GOVERNOR.state(id) == PENDING, "the proposal is not pending");
        address voter = makeAddr("voter");
        vm.prank(0xF977814e90dA44bFA03b6295A0616a897441aceC);
        COMP.delegate(voter);
        vm.prank(0x5a52E96BAcdaBb82fd05763E25335261B270Efcb);
        COMP.delegate(voter);

        moveTo(GOVERNOR.proposalSnapshot(id) + 1);
        vm.prank(voter);
        GOVERNOR.castVote(id, 1);
        moveTo(GOVERNOR.proposalDeadline(id) + 1);
        GOVERNOR.queue(id);
        vm.warp(GOVERNOR.proposalEta(id) + 1);
        GOVERNOR.execute(id);
        assertEq(GOVERNOR.state(id), EXECUTED, "the proposal did not execute");
    }

    function moveTo(uint256 blockNumber) internal {
        vm.warp(block.timestamp + (blockNumber - block.number) * 12);
        vm.roll(blockNumber);
    }
}
