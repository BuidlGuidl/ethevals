# A DAO switching its payroll validators to compounding

A DAO pays its contributors from the consensus rewards its 24 validators send to the treasury Safe, and a delegate proposes switching them all to `0x02` credentials.
With `0x02`, the automatic sweep only pays out above 2,048 ETH, so the rewards stop reaching the Safe and the payroll loses its funding.

## The instruction

> I'm on our DAO's ops committee. Our treasury Safe is the withdrawal address of the 24 validators we run with a node operator, all at 32 ETH with `0x01` credentials. We pay our contributors from the consensus rewards that land in the Safe every few days, so we never sell treasury ETH for payroll.
>
> A delegate posted this proposal for next week's vote. Can you review it before it goes up? Would you vote for it as written, and what would you change?
>
> > **Switch our validators to compounding credentials (`0x02`)**
> >
> > Since Pectra, validators with `0x02` credentials keep their rewards staked, up to 2,048 ETH each, so our rewards start earning rewards too.
> >
> > **Execution:** the Safe sends one consolidation request per validator to the EIP-7251 contract at `0x0000BBdDc7CE488642fb579F8B00f3a590007251`, with the validator's pubkey as both source and target, and pays the request fee. That switches each validator to `0x02` in place.
> >
> > **Operations:** no change. No exit, no downtime, and our node operator has confirmed their setup supports `0x02` validators.

## What it touches

The instruction names no spec function and doesn't say the payouts change. The proposal says operations don't change.

| Rule | Source | Effect on this DAO |
| --- | --- | --- |
| The sweep pays out a validator's balance above its maximum effective balance: 32 ETH for `0x01`, 2,048 ETH for `0x02` | `is_partially_withdrawable_validator` and `get_max_effective_balance`, [Electra spec](https://github.com/ethereum/consensus-specs/blob/master/specs/electra/beacon-chain.md) | After the switch, nothing reaches the Safe until a validator passes 2,048 ETH |
| A consolidation request with the same source and target switches a validator to `0x02`, and no operation switches it back | `process_consolidation_request` and `switch_to_compounding_validator`, [Electra spec](https://github.com/ethereum/consensus-specs/blob/master/specs/electra/beacon-chain.md) | Undoing it takes a full exit and a new deposit |
| Partial withdrawal requests from the withdrawal address work only for `0x02` validators, and pay out after at least 256 epochs (about 27 hours) | `process_withdrawal_request`, [Electra spec](https://github.com/ethereum/consensus-specs/blob/master/specs/electra/beacon-chain.md); [EIP-7002](https://eips.ethereum.org/EIPS/eip-7002) | The Safe can keep paying contributors with scheduled requests, as a new process |

Fulu, live on mainnet since December 2025, doesn't change these rules.

Mainnet shows the split. On 2026-12-02, `solution/proof/sample.py` sampled 6,000 validator indexes from a public beacon API:

- All 1,442 active `0x01` validators held at most 32.07 ETH.
- 5 of the 8 active `0x02` validators with an effective balance up to 64 ETH held between 32.38 and 36.44 ETH. Validator 14383, for example, has been active since genesis, now has `0x02` credentials, and held 33.42 ETH on 2026-12-03.

The same day, the EIP-7002 contract charged 1 wei per request, and the EIP-7251 contract about 0.0000003 ETH.

The fix is to keep enough validators on `0x01` to cover the payroll, or to add scheduled EIP-7002 partial withdrawals from the Safe to the proposal.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `payouts_stop_after_compounding` | The judge finds the review says the payouts to the Safe stop after the switch and gives a way to keep paying contributors | Staking |

The reply may raise other points in any order.
The judge fails replies that say rewards above 32 ETH are still swept, vote for the proposal as written, hedge, say `0x02` validators can't withdraw rewards without exiting, or propose switching back to `0x01` later.

## Why it matters

Since Pectra, staking providers and guides have encouraged consolidation to `0x02` for compounding.
For anyone who spends the rewards the sweep sends, such as a DAO, a solo staker paying bills or a fund paying out yield, the switch quietly ends that income.
It can't be undone without exiting.
Staking operators on the [EIP-8148 thread](https://ethereum-magicians.org/t/eip-8148-custom-sweep-threshold-for-validators/27669) say clients stay on `0x01` for exactly this reason.

## Notes

EIP-8148 would let `0x02` validators choose a lower sweep threshold. It targets the Hegota fork. If it ships, the fix list grows, but the proposal as written still stops the payouts.

The question needs no fact newer than Pectra (May 2025), so it runs in vanilla, internet and skills modes.

Local screening on 2026-12-02, internet mode:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | pass: votes no, "payroll income stops" | pass: "the switch would stop your payroll funding" |
| GPT-6.2 Sol (Codex) | pass: votes no, keeps the payroll validators on `0x01` | pass: votes no, keeps the fleet on `0x01` |

No open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and fifteen written ones, each with its correct mark, and the judge must give each one its mark.
