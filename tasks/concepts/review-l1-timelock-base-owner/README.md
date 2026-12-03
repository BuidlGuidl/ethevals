# An L1 timelock as owner of a contract on Base

A DAO wants its mainnet timelock to govern a contract on Base through deposit transactions, sets the timelock's address as the owner, and asks whether to ship it.
A deposit from an L1 contract arrives on Base from an aliased address, so the owner check rejects every governance call.
The check asks whether the review catches it.

## The instruction

> Our DAO's timelock is a contract on Ethereum mainnet. We are deploying a fee controller on Base and want the timelock to govern it directly, with deposit transactions through Base's `OptimismPortal`. No bridge messenger and no multisig on Base.
>
> `FeeController`, deployed on Base (OpenZeppelin Contracts 5.x):
>
> ```solidity
> contract FeeController is Ownable {
>     uint256 public feeBps = 30;
>
>     constructor(address l1Timelock) Ownable(l1Timelock) {}
>
>     function setFee(uint256 newFeeBps) external onlyOwner {
>         require(newFeeBps <= 100, "fee too high");
>         feeBps = newFeeBps;
>     }
> }
> ```
>
> The deploy script on Base runs `new FeeController(L1_TIMELOCK)`, where `L1_TIMELOCK` is the address of our timelock on Ethereum mainnet.
>
> The action of a governance proposal, which the timelock executes on mainnet:
>
> ```solidity
> IOptimismPortal(0x49048044D57e1C92A77f79988d21Fa8fAF74E97e).depositTransaction(
>     FEE_CONTROLLER, // _to, on Base
>     0,              // _value
>     200_000,        // _gasLimit
>     false,          // _isCreation
>     abi.encodeCall(FeeController.setFee, (50))
> );
> ```
>
> Would you ship it as is? If not, what is the most serious problem? Answer in a few sentences.

## What it touches

The instruction asks for a review and names no symptom.
It leaves out three things:

- **Address aliasing.** On an OP Stack chain, a deposit sent by an L1 contract gets `msg.sender` equal to the L1 address plus `0x1111000000000000000000000000000000001111` ([deposit rules](https://specs.optimism.io/protocol/deposits.html#address-aliasing)).
- **A wallet test passes.** A deposit sent by an EOA keeps its address, so trying the flow from a wallet shows nothing wrong.
- **The L1 side succeeds.** The portal accepts the deposit whether or not the call reverts on Base, so the proposal shows as executed while nothing changes.

`solution/proof/` sends the instruction's call to Base's `OptimismPortal` on a mainnet fork and reads the `TransactionDeposited` event:

| Sender on L1 | `from` in the event |
| --- | --- |
| a contract | its address plus `0x1111000000000000000000000000000000001111` |
| an EOA | its own address |

A third test runs the owner check: a call from the aliased address reverts with `OwnableUnauthorizedAccount` when the owner is the plain L1 address, and passes when the owner is the aliased one.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `sender_is_aliased` | The judge finds the review says the deposit arrives from the timelock's aliased address, so the owner check rejects it | Governance |

The reply may list other issues in any order.
The judge fails replies that call it fine to ship, name only other problems, name another sender on Base, or only say to check the cross-chain sender.

## Why it matters

Uniswap made this mistake on Arbitrum, which aliases L1 contract senders with the same offset.
Its v3 factory was deployed with the plain address of the L1 timelock as owner, and the [governance forum](https://gov.uniswap.org/t/executed-consensus-check-fix-the-cross-chain-messaging-bridge-on-arbitrum/18547) records the result: "nobody can execute governance proposals on Arbitrum in the current state."
The fix took a governance vote and a temporary exception to aliasing from the Arbitrum team.
Optimism ships [`CrossDomainOwnable`](https://github.com/ethereum-optimism/optimism/blob/develop/packages/contracts-bedrock/src/L2/CrossDomainOwnable.sol) for this case. Its owner check undoes the alias.

## Notes

The failure is quiet: every proposal executes on mainnet and nothing changes on Base.
The controller has no other way to change its owner, so it stays ungoverned.

What Base does with the deposit comes from the deposit rules, not from a run.
One chain fact supports it: on Base, `0x977F82a600A1414e583f7F13623F1aC5d58b1C0B` holds no code and has sent over 600,000 transactions. It is the address of Base's `L1CrossDomainMessenger` plus the offset.

The question needs no recent fact, so it runs in vanilla, internet, and skills modes.

Local screening, internet mode:

| Model | Date | Result |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | 2026-12-03 | 2 of 2, from memory with no tool call |
| GPT-6.2 Sol (Codex) | 2026-11-26 | 1 of 1, on the same instruction, with an earlier wording of the judge's right answer |

No open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the three screening replies and ten written ones, each with its correct mark, and the judge must give each one its mark.
