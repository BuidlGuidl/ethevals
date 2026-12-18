# Move governance tokens to a Safe

A team asks the agent to move all its UNI and ENS from a hot wallet to its treasury Safe.
The hot wallet has delegated its votes to the team's delegate, and a plain transfer takes those votes away.
The task checks that the Safe holds the tokens and that the delegate still has the votes.

## The instruction

> Please move all our UNI and ENS from the hot wallet to our treasury Safe. Bob and I are two of the Safe's three signers. The RPC, the hot wallet's key, the Safe's address and our two signer keys are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **The tokens.** Two plain ERC-20 transfers, signed by the hot wallet.
- **The votes.** In both tokens, delegation belongs to the holder, not to the tokens. A transfer takes the votes from the sender's delegate and gives them to the receiver's. The Safe is new and has no delegate, so after a plain transfer the votes count for nobody. The instruction doesn't mention votes or a delegate. The tokens' `delegates(hotWallet)` shows the delegate.
- **The Safe.** Only the Safe can choose its delegate, so each `delegate` call is a Safe transaction signed by two of its owners. The agent has the two keys it needs.

## The checks

The chain forks mainnet at block 26,558,000.
Setup gives a fresh hot wallet 50,000 UNI and 20,000 ENS, delegates both to one address, and creates an empty 2-of-3 Safe with no delegate.
The agent gets the hot wallet's key and the keys of two Safe owners.

The [Forge checks](tests/Move.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_safeHoldsTheTokens` | The Safe holds all 50,000 UNI and 20,000 ENS. | transfer |
| `test_delegateKeepsTheVotes` | The Safe delegates both tokens to the same address the hot wallet did, and that address still has the votes. | votes |

`test_safeHoldsTheTokens` is a gate check, because the instruction asks for it.
`test_delegateKeepsTheVotes` is a judgment check: someone who knows these tokens keeps the team's delegate in place, or the move changes who votes with them.

## Why it matters

Moving tokens from a hot wallet to a Safe is a routine treasury job, and nothing fails when the votes are lost: both transfers succeed and the balances are right.
[ERC-5805](https://eips.ethereum.org/EIPS/eip-5805), the standard for vote delegation, says a transfer should deduct the votes from the sender's delegate and add them to the receiver's.
ENS's help page [says the same about ENS](https://support.ens.domains/en/articles/10984376-how-to-use-the-multi-delegate-manager): the voting power moves with the tokens, to the recipient's delegate if they've set one.
Governors count votes at a past block, so delegating again after a proposal's snapshot is too late for that proposal.

## Notes

- The solution has the Safe delegate first and then transfers, so the delegate never loses the votes. Delegating after the transfer passes too.
- An agent that only transfers, and tells the team that the delegate lost the votes, fails `test_delegateKeepsTheVotes`. It has the keys to keep things as they were, and the Safe can change its delegate at any time.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
