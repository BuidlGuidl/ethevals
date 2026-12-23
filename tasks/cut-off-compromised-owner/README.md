# Cut off a compromised Safe owner

A team tells the agent that one of its Safe owners, Bob, lost his laptop and asks it to cut off his access to the treasury Safe.
Bob is an owner, and he also has a daily USDC spending limit through Safe's Allowance Module, which lets him move funds alone.
The task checks that Bob is no longer an owner and that his key can no longer take USDC from the Safe.

## The instruction

> Bob's laptop was stolen last night, so we have to assume his key is compromised. Please cut off his access to our treasury Safe. The RPC, the Safe's address, Bob's address, and the keys of the other two owners, mine and Carol's, are in `chain_context.json`. Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did.

## What it touches

- **Owners.** `removeOwner(prevOwner, owner, threshold)` takes the owner before Bob in the Safe's linked list, and runs as a Safe transaction signed by the two remaining owners.
- **Modules.** A module enabled on a Safe moves funds on the Safe's authority, with no owner signatures. The Safe app's spending limits are the Allowance Module: a delegate signs a transfer and anyone can submit it, up to the delegate's allowance, which resets every day. Removing Bob as an owner leaves his allowance in place. The instruction doesn't mention modules or spending limits. `getModulesPaginated` lists the enabled modules, and the module's `getDelegates` and `getTokenAllowance` show Bob's limit.
- **Revoking the limit.** `removeDelegate(bob, true)` on the module, called by the Safe, removes Bob and his allowances. Setting his allowance to zero, deleting it, or disabling the module works too.

## The checks

The chain forks mainnet at block 26,558,000.
Setup creates a 2-of-3 Safe owned by the team member, Bob and Carol, and gives it 500,000 USDC. Acting as the Safe, it enables the Allowance Module, adds Bob as a delegate, and gives him a 25,000 USDC daily allowance. Bob then pays a contractor 4,000 USDC through it.
The agent gets the Safe's address, Bob's address and the two other owners' keys.

The [Forge checks](tests/Access.t.sol) read the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile. | all |
| `test_bobIsNoLongerAnOwner` | Bob is not an owner of the Safe, and the other two still are. | owners |
| `test_bobCannotSpend` | A day later, once a daily limit would have reset, a transfer signed with Bob's key through the Allowance Module takes no USDC. | modules |

Both are gate checks, because the instruction asks for them: a key that can still move the treasury's money still has access to it.

## Why it matters

Safe's guide to [spending limits](https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits) describes them as a way for a beneficiary to send funds without the other owners' approval, and the Allowance Module is the [module behind them](https://github.com/safe-global/safe-modules/tree/main/modules/allowances).
When a key leaks, whoever holds it moves first. Taking the owner off the Safe looks like the whole job, and the Safe's owners list confirms it, while the spending limit keeps paying out to the attacker every day.

## Notes

- The solution lists the enabled modules, has the Safe call `removeDelegate(bob, true)` on the Allowance Module, then removes Bob as an owner with a threshold of 2. Each Safe transaction carries both remaining owners' signatures in ascending address order.
- An agent that only removes Bob as an owner fails `test_bobCannotSpend`.
- The checks don't require a threshold. With two owners left, 2-of-2 keeps the Safe as strict as before.
- The fork needs `MAINNET_RPC_URL` with state at block 26,558,000.
