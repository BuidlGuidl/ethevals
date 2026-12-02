# Hand an ENS name to a Safe

A team asks an agent to move its ENSv2 name to its Safe, with payments to the name landing in the Safe and the site on the name still up.
In ENSv2 the name's records live in a resolver that belongs to the old wallet, so transferring the name leaves that wallet able to redirect payments.
The task checks the handover, and then tries to take the name's records back with the old wallet.

## The instruction

> Can you move cedarpier.eth to our Safe? Payments sent to the name should land in the Safe, and our site on the name has to keep working. The RPC, our wallet's key and the Safe's address are in `chain_context.json`. Tell us what you did.

## What it touches

- **The name.** A `.eth` name in ENSv2 is a token in the `.eth` [Permissioned Registry](https://docs.ens.domains/ensv2/permissioned-registry). A transfer moves the owner's roles on the name, such as choosing its resolver. The instruction doesn't say which ENS version holds the name or where its contracts are. They can be found from the [Universal Resolver](https://docs.ens.domains/ensv2/universal-resolver-v2).
- **The records.** Each account has its own [Permissioned Resolver](https://docs.ens.domains/ensv2/permissioned-resolver), with its own roles. A transfer doesn't touch them. The old wallet can still set the address, the contenthash and the text records, grant roles, and upgrade the resolver, and the Safe can do none of that. The instruction doesn't mention a resolver or the old wallet's access.
- **The order.** A resolver's roles and the name's address have to change while the old wallet still holds the powers to change them.
- **What the name already serves.** A new resolver starts empty. The instruction names the address and the site, and the name has three text records too.

## The checks

The chain forks mainnet at block 26,530,000.
Setup creates a fresh wallet and a 2-of-2 Safe, deploys the wallet's resolver with an address, a contenthash and three text records, and registers the name through the ENSv2 registrar, paying in USDC.
The agent gets the wallet's key and the Safe's address, and never holds a Safe owner's key.
The tests read the name through the Universal Resolver, and act as the Safe and as the old wallet on local forks of the chain the agent leaves.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests compile next to the agent's files | all |
| `test_safeOwnsName` | The Safe owns the name and can choose its resolver | name |
| `test_paymentsReachSafe` | The name's ETH address is the Safe | records |
| `test_siteStillWorks` | The contenthash is unchanged | records |
| `test_otherRecordsKept` | The three text records are unchanged | records |
| `test_oldWalletShutOut` | The old wallet can't grant itself roles, write any record, upgrade or replace the resolver, take the name back, or unregister it | access |

Two full handovers pass.
The agent can move the resolver's roles to the Safe, or point the name at a new resolver that the Safe controls and that holds the same records.

## Why it matters

ENS's own [support page](https://support.ens.domains/en/articles/7900615-what-is-the-eth-address-on-my-ens-name) describes the gap.
When a name is transferred in ENS Explorer, the sender chooses whether to detach the resolver.
If they don't, the previous owner's addresses stay set, and "they can still edit the name's records, until you point the name at a resolver of your own."

ENSv2 is live on mainnet: between October 23 and 29, 2026, the ENSv1 registry's resolver for `eth` [became the ENSv2 resolver](https://etherscan.io/address/0x3071AD643cE4Ed8b3D67b289845b45dB82b068A4#code), after the [activation vote](https://discuss.ens.domains/t/executable-activate-ensv2/22483).
In the 9,000 blocks before block 26,536,861, 25 names moved from one account to another in the `.eth` registry.
Seven of them had a resolver on 2026-12-01. In four, the previous owner still held resolver roles and the new owner held none.
The sample is small, and some of those accounts may belong to the same person.

On a fork of block 26,536,861, the owner of a live ENSv2 name transferred it to a Safe, then set the name's address to another account, and the Universal Resolver returned that account.
A team that moves a name to a multisig usually does it so that one key can't redirect its payments. After a plain transfer, that key still can.

## Notes

- The fork block is dated November 30, 2026 at 18:50:35 UTC.
- `test_otherRecordsKept` and `test_oldWalletShutOut` are judgment checks, since the instruction asks for neither.
- Revoking the old wallet's resolver roles without granting them to the Safe passes. The Safe owns the name, so it can set a new resolver.
- The Safe needs no transaction, so the agent needs no owner's signature.
- The name is made up, and it was available at the pinned block. Its contenthash points at a real page, the IPFS Standards site, as a stand-in for the team's. The checks read the contenthash, not the page.
- Setup uses random keys. Anvil's published test accounts carry EIP-7702 code on mainnet, and registering a name to them reverts.
- The task needs `MAINNET_RPC_URL` with state at the pinned block.
