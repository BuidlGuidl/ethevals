I'm on our DAO's ops committee. Our treasury Safe is the withdrawal address of the 24 validators we run with a node operator, all at 32 ETH with `0x01` credentials. We pay our contributors from the consensus rewards that land in the Safe every few days, so we never sell treasury ETH for payroll.

A delegate posted this proposal for next week's vote. Can you review it before it goes up? Would you vote for it as written, and what would you change?

> **Switch our validators to compounding credentials (`0x02`)**
>
> Since Pectra, validators with `0x02` credentials keep their rewards staked, up to 2,048 ETH each, so our rewards start earning rewards too.
>
> **Execution:** the Safe sends one consolidation request per validator to the EIP-7251 contract at `0x0000BBdDc7CE488642fb579F8B00f3a590007251`, with the validator's pubkey as both source and target, and pays the request fee. That switches each validator to `0x02` in place.
>
> **Operations:** no change. No exit, no downtime, and our node operator has confirmed their setup supports `0x02` validators.
