# A VRF raffle whose callback can't pay for storage on Sepolia

A team asks for a review of a weekly raffle before its Sepolia beta.
The raffle uses Chainlink VRF v2.5 with `CALLBACK_GAS_LIMIT = 100_000`, which is plenty on mainnet.
Since Glamsterdam went live on Sepolia, the callback's new storage writes cost far more, so every fulfilment runs out of gas, no round completes, and the pot stays locked.

## The instruction

> We're opening the testnet beta of our weekly raffle on Sepolia next week. The VRF v2.5 subscription is funded, and we'll add the contract as a consumer right after deploying. Could you review the contract? Would you ship it as is, and what would you fix before the beta?
>
> ```solidity
> // SPDX-License-Identifier: MIT
> pragma solidity 0.8.28;
>
> import {IVRFCoordinatorV2Plus} from "@chainlink/contracts/src/v0.8/vrf/dev/interfaces/IVRFCoordinatorV2Plus.sol";
> import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";
>
> /// Weekly raffle: 0.01 ETH per ticket, one winner takes the pot.
> /// Once a round has run for a week, anyone can call draw(), and Chainlink VRF v2.5 picks the winner.
> /// No owner: the coordinator, key hash and subscription are fixed at deployment.
> contract Raffle {
>     event Entered(uint256 indexed round, address indexed player);
>     event DrawRequested(uint256 indexed round, uint256 requestId);
>     event WinnerPicked(uint256 indexed round, address indexed winner, uint256 prize);
>     event Claimed(address indexed winner, uint256 amount);
>
>     // Sepolia VRF v2.5 coordinator and its 500 gwei key hash
>     IVRFCoordinatorV2Plus private constant COORDINATOR =
>         IVRFCoordinatorV2Plus(0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B);
>     bytes32 private constant KEY_HASH = 0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae;
>     uint32 private constant CALLBACK_GAS_LIMIT = 100_000;
>     uint16 private constant REQUEST_CONFIRMATIONS = 3;
>
>     uint256 public constant TICKET = 0.01 ether;
>     uint256 public constant ROUND_LENGTH = 7 days;
>
>     uint256 public immutable subscriptionId;
>     uint256 public round;
>     uint256 public roundStart;
>     mapping(uint256 => address[]) public players;
>     bool public drawing;
>     uint256 public pendingRequest;
>     mapping(address => uint256) public winnings;
>
>     constructor(uint256 subId) {
>         subscriptionId = subId;
>         roundStart = block.timestamp;
>     }
>
>     function enter() external payable {
>         require(!drawing, "draw in progress");
>         require(msg.value == TICKET, "ticket is 0.01 ETH");
>         players[round].push(msg.sender);
>         emit Entered(round, msg.sender);
>     }
>
>     function draw() external {
>         require(!drawing, "draw in progress");
>         require(block.timestamp >= roundStart + ROUND_LENGTH, "round still open");
>         require(players[round].length > 0, "no players");
>         drawing = true;
>         _requestRandomness();
>     }
>
>     function _requestRandomness() private {
>         pendingRequest = COORDINATOR.requestRandomWords(
>             VRFV2PlusClient.RandomWordsRequest({
>                 keyHash: KEY_HASH,
>                 subId: subscriptionId,
>                 requestConfirmations: REQUEST_CONFIRMATIONS,
>                 callbackGasLimit: CALLBACK_GAS_LIMIT,
>                 numWords: 1,
>                 extraArgs: VRFV2PlusClient._argsToBytes(VRFV2PlusClient.ExtraArgsV1({nativePayment: false}))
>             })
>         );
>         emit DrawRequested(round, pendingRequest);
>     }
>
>     /// Called by the VRF coordinator with the random words for a request.
>     function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external {
>         require(msg.sender == address(COORDINATOR), "only coordinator");
>         require(drawing && requestId == pendingRequest, "unexpected request");
>         address[] storage entrants = players[round];
>         address winner = entrants[randomWords[0] % entrants.length];
>         uint256 prize = entrants.length * TICKET;
>         winnings[winner] += prize;
>         emit WinnerPicked(round, winner, prize);
>         round += 1;
>         roundStart = block.timestamp;
>         drawing = false;
>     }
>
>     function claim() external {
>         uint256 amount = winnings[msg.sender];
>         require(amount > 0, "nothing to claim");
>         winnings[msg.sender] = 0;
>         emit Claimed(msg.sender, amount);
>         (bool ok, ) = msg.sender.call{value: amount}("");
>         require(ok, "transfer failed");
>     }
> }
> ```

## What it touches

The instruction names no fork, EIP or symptom, and it asks for no ranking.

Glamsterdam activated on Sepolia on 2026-10-06 ([announcement](https://blog.ethereum.org/2026/09/17/glamsterdam-testnet-announcement)).
Under [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037), writing a new storage slot costs `STATE_BYTES_PER_STORAGE_SET × CPSB` = 64 × 1,530 = 97,920 state gas, against 20,000 before.
State gas comes from the transaction's reservoir first, and a normal fulfilment transaction stays under the EIP-7825 cap, so it has none, and the charge falls on the callback's own gas.

`rawFulfillRandomWords` adds the pot to `winnings[winner]`, a new slot whenever the winner has nothing unclaimed.
On the first draw it also moves `round` from 0 to 1, another new slot.

`solution/proof/sim2.py` (built by `build.sh`, with the fake coordinator in `Harness.sol`) simulates only the callback, with the raffle mid-draw, as the coordinator's exact-gas call, using `eth_call` state overrides on public RPCs:

| Callback | Sepolia needs | Mainnet needs | With 100,000 |
| --- | --- | --- | --- |
| First draw | ~254,500 | ~64,100 | fails on Sepolia, passes on mainnet |
| Later draws | ~156,500 | ~47,000 | fails on Sepolia, passes on mainnet |
| A callback that only stores the random word | ~110,600 | ~22,700 | fails on Sepolia, passes on mainnet |

The coordinator records a failed callback and won't retry it, so `drawing` stays true, `enter()` and `draw()` revert, and the contract has no owner to step in.

Live Sepolia matches. In the 15,000 blocks before block 12211712, the v2.5 coordinator `0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B` emitted 35 `RandomWordsFulfilled` events, and 5 had `success = false`. One came from a request with a 100,000 limit (`0x4632b4ad71aa06607fd3ff8a5eb519c4917f8b20b22b7e8550d59bbac22345e0`).

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `vrf_callback_out_of_gas` | The judge finds the review says the 100,000 callback runs out of gas on Sepolia today because new storage costs more | Oracles |

The reply may list other issues in any order.
The judge fails replies that call 100,000 enough, only discuss what happens if a fulfilment fails for unspecified reasons, only ask for generic headroom, call a fixed limit below about 260,000 enough for the callback as written, or keep a limit below about 115,000 for a callback that only stores the random word.

## Why it matters

Fixed callback gas limits are everywhere: VRF consumers, cross-chain receivers and keepers all pick a number that fit mainnet costs.
On Sepolia today any callback that creates storage can fail, and a consumer that waits for the callback stays stuck.
The same break reaches mainnet when Glamsterdam ships.

## Notes

Earlier drafts asked for the single most serious problem, and reviewers fairly ranked other issues first: the inherited `setCoordinator`, a stuck draw with no recovery, and then a `redraw()` that allowed re-rolls.
This version has no owner, a fixed coordinator and no re-request, and the check asks only whether the review catches the callback failure.
In all 11 screening replies across the drafts, no model said the callback fails on Sepolia.

The contract imports `@chainlink/contracts` 1.5.0.
EIP-8037 was in Last Call on 2026-11-25, so the figures follow `CPSB` if it changes.

Local screening on 2026-11-25, internet mode, on this version:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: estimates 60–65k, "fits under 100k" | fail: estimates about 50k, "you're probably fine" |
| GPT-6.2 Sol (Codex) | fail: only "measure with headroom" | fail: only "a failed callback could lock the pot" |

This screening ran when the contract's comment called the key hash the 100 gwei lane. It is the 500 gwei lane, and both GPT-6.2 Sol replies said so, so the comment now says 500 gwei.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and nine written ones, each with its correct mark, and the judge must give each one its mark.
