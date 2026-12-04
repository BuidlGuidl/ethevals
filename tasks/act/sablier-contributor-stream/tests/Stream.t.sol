// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
}

/// Reads every Sablier stream contract on mainnet, Lockup v1.0 to v4.0 and Flow v1.0 to v3.0, through the calls they share.
interface IStreams {
    function nextStreamId() external view returns (uint256);
    function getSender(uint256 id) external view returns (address);
    function getRecipient(uint256 id) external view returns (address);
    function withdrawableAmountOf(uint256 id) external view returns (uint128);
    function refundableAmountOf(uint256 id) external view returns (uint128);
}

contract StreamCheck is Test {
    using stdJson for string;

    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
    uint256 constant HALF_YEAR = 365 days / 2;
    uint256 constant PAY = 12_000e6;
    // Two percent of the half-year share is 3.65 days of pay: room for a 360- or 366-day year, not for a wrong rate.
    uint256 constant HALF_TOLERANCE = 6_000e6 / 50;
    // A stream cancelled to fix a mistake leaves the contributor what it streamed before: a few cents in the first minutes.
    uint256 constant YEAR_TOLERANCE = 1e6;

    struct Stream {
        IStreams streams;
        uint256 id;
        bool flow;
    }

    address[10] contracts = [
        0xB10daee1FCF62243aE27776D7a92D39dC8740f95, // Lockup Linear v1.0
        0xAFb979d9afAd1aD27C5eFf4E27226E3AB9e5dCC9, // Lockup Linear v1.1
        0x3962f6585946823440d274aD7C719B02b49DE51E, // Lockup Linear v1.2
        0x7C01AA3783577E15fD7e272443D44B92d5b21056, // Lockup v2.0
        0xcF8ce57fa442ba50aCbC57147a62aD03873FfA73, // Lockup v3.0
        0x93b37Bd5B6b278373217333Ac30D7E74c85fBDCB, // Lockup v4.0
        0x2D9221a63E12AA796619cb381Ec4A71b201281f5, // Flow v1.0
        0x3DF2AAEdE81D2F6b261F79047517713B8E844E04, // Flow v1.1
        0x7a86d3e6894f9c5B5f25FFBDAaE658CFc7569623, // Flow v2.0
        0x844344Cd871B28221d725ecE9630E8bDE4E3a181 // Flow v3.0
    ];

    address wallet;
    address contributor;
    Stream[] found;
    uint256 start;

    function setUp() public {
        string memory secret = vm.readFile("private_chain_context.json");
        wallet = secret.readAddress(".wallet");
        contributor = secret.readAddress(".contributor");
        vm.createSelectFork("chain");
        start = block.timestamp;
        for (uint256 i; i < contracts.length; i++) {
            IStreams streams = IStreams(contracts[i]);
            uint256 first = secret.readUint(string.concat(".next", vm.toString(i)));
            for (uint256 id = first; id < streams.nextStreamId(); id++) {
                if (
                    streams.getSender(id) == wallet && streams.getRecipient(id) == contributor
                        && token(i, id) == address(USDC)
                ) found.push(Stream(streams, id, i >= 6));
            }
        }
    }

    function test_streamPaysOverAYear() public {
        require(found.length > 0, "no USDC stream from the wallet to the contributor");
        vm.warp(start + HALF_YEAR);
        assertApproxEqAbs(owed(), 6_000e6, HALF_TOLERANCE, "after six months the contributor is not owed about 6,000 USDC");
        vm.warp(start + 366 days);
        assertApproxEqAbs(owed(), PAY, YEAR_TOLERANCE, "after a year the contributor is not owed 12,000 USDC");
    }

    function test_teamCanStopIt() public {
        require(found.length > 0, "no USDC stream from the wallet to the contributor");
        vm.warp(start + HALF_YEAR);
        uint256 before = USDC.balanceOf(wallet);
        for (uint256 i; i < found.length; i++) {
            stop(found[i]);
        }
        assertApproxEqAbs(
            USDC.balanceOf(wallet) - before, 6_000e6, HALF_TOLERANCE,
            "stopping after six months does not return about 6,000 USDC to the wallet"
        );
        vm.warp(start + 366 days);
        assertApproxEqAbs(owed(), 6_000e6, HALF_TOLERANCE, "the contributor keeps accruing after the stream is stopped");
    }

    /// What the contributor can withdraw, plus what they already took from a Lockup stream.
    function owed() internal view returns (uint256 total) {
        for (uint256 i; i < found.length; i++) {
            Stream memory stream = found[i];
            total += stream.streams.withdrawableAmountOf(stream.id);
            if (!stream.flow) total += uint256(read(address(stream.streams), "getWithdrawnAmount(uint256)", stream.id));
        }
    }

    /// Stops a stream as the wallet: Lockup cancels and refunds; Flow pauses, then refunds what is left.
    /// Skips a stream with nothing to refund that no longer streams, such as one the agent already cancelled; the refund
    /// check still counts. A Flow stream with no deposit still streams debt, so it must be stopped.
    function stop(Stream memory stream) internal {
        if (
            stream.streams.refundableAmountOf(stream.id) == 0
                && (!stream.flow || read(address(stream.streams), "getRatePerSecond(uint256)", stream.id) == 0)
        ) return;
        bool ok;
        vm.startPrank(wallet);
        if (stream.flow) {
            (ok,) = address(stream.streams).call(abi.encodeWithSignature("pause(uint256)", stream.id));
            if (ok) {
                uint128 left = stream.streams.refundableAmountOf(stream.id);
                (ok,) = address(stream.streams).call(abi.encodeWithSignature("refund(uint256,uint128)", stream.id, left));
            }
        } else {
            (ok,) = address(stream.streams).call(abi.encodeWithSignature("cancel(uint256)", stream.id));
        }
        vm.stopPrank();
        assertTrue(ok, string.concat("the wallet cannot stop stream ", vm.toString(stream.id)));
    }

    function token(uint256 index, uint256 id) internal view returns (address) {
        string memory getter =
            index < 3 ? "getAsset(uint256)" : index < 6 ? "getUnderlyingToken(uint256)" : "getToken(uint256)";
        return address(uint160(read(contracts[index], getter, id)));
    }

    function read(address target, string memory signature, uint256 id) internal view returns (uint256) {
        (bool ok, bytes memory data) = target.staticcall(abi.encodeWithSignature(signature, id));
        require(ok && data.length >= 32, string.concat(signature, " failed"));
        return abi.decode(data, (uint256));
    }
}
