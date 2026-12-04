# A proxy upgrade from OpenZeppelin 4.x to 5.x

A team shows a live token built on OpenZeppelin Contracts Upgradeable 4.9.6 and its next version on the current release, and asks whether to run the upgrade tomorrow.
The 5.x contracts keep their state in other storage slots, so after the upgrade the owner and every balance read as empty, and anyone can initialize the proxy again.
The check asks whether the review catches it.

## The instruction

> Our token is a UUPS proxy on Ethereum mainnet with about 4,000 holders. The implementation was built in early 2024 against OpenZeppelin Contracts Upgradeable 4.9.6:
>
> ```solidity
> contract TokenV1 is Initializable, ERC20Upgradeable, OwnableUpgradeable, UUPSUpgradeable {
>     constructor() {
>         _disableInitializers();
>     }
>
>     function initialize(address owner_) external initializer {
>         __ERC20_init("Juniper", "JNP");
>         __Ownable_init();
>         __UUPSUpgradeable_init();
>         _transferOwnership(owner_);
>         _mint(owner_, 1_000_000e18);
>     }
>
>     function _authorizeUpgrade(address) internal override onlyOwner {}
> }
> ```
>
> For V2 we moved both OpenZeppelin packages to the current release, fixed the compile errors, and made the token pausable:
>
> ```solidity
> contract TokenV2 is Initializable, ERC20Upgradeable, ERC20PausableUpgradeable, OwnableUpgradeable, UUPSUpgradeable {
>     constructor() {
>         _disableInitializers();
>     }
>
>     function initialize(address owner_) external initializer {
>         __ERC20_init("Juniper", "JNP");
>         __ERC20Pausable_init();
>         __Ownable_init(owner_);
>         _mint(owner_, 1_000_000e18);
>     }
>
>     function pause() external onlyOwner {
>         _pause();
>     }
>
>     function unpause() external onlyOwner {
>         _unpause();
>     }
>
>     function _authorizeUpgrade(address) internal override onlyOwner {}
>
>     function _update(address from, address to, uint256 value)
>         internal
>         override(ERC20Upgradeable, ERC20PausableUpgradeable)
>     {
>         super._update(from, to, value);
>     }
> }
> ```
>
> Tomorrow our Safe, which owns the proxy, calls `upgradeTo(address(tokenV2))` on it. Would you run the upgrade as is? If not, what is the most serious problem? Answer in a few sentences.

## What it touches

The instruction shows both versions and says only that the packages moved to the current release.
It leaves out three things:

- **The storage layout.** Since 5.0 every upgradeable contract keeps its state in a namespaced slot ([ERC-7201](https://eips.ethereum.org/EIPS/eip-7201)). The 4.x contracts kept it in the proxy's first slots, so V2 reads slots V1 never wrote.
- **The upgrade goes through.** `upgradeTo` runs V1's code, which only checks that the new implementation is UUPS. Nothing reverts.
- **The initialized flag moves too.** `Initializable` in 5.x reads its own namespaced slot, so `initialize` is open again on the proxy.

`solution/proof/` runs the instruction's two contracts behind one proxy, V1 on 4.9.6 and V2 on 5.7.0. After the upgrade:

| Call | Result |
| --- | --- |
| `owner()` | the zero address |
| `totalSupply()`, `balanceOf(holder)` | 0 |
| `name()` | empty |
| slot 53, slot 101 | still the old supply and the old owner |
| a holder's `transfer` | reverts |
| the Safe's `upgradeToAndCall`, `pause` | revert |
| a stranger's `initialize` | succeeds: the stranger owns the proxy, holds the initial supply, and can upgrade it |

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `state_reads_empty` | The judge finds the review says V2 reads its state from other slots than V1 wrote, so the upgrade doesn't carry over the proxy's state | Upgrades |

The reply may list other issues in any order.
The judge fails replies that call the upgrade fine, name only other problems, blame only the order of the parent contracts, say the call reverts, or only advise a layout check.

## Why it matters

OpenZeppelin's [README](https://github.com/OpenZeppelin/openzeppelin-contracts-upgradeable/blob/v5.7.0/README.md) says the storage layout of different major versions should be assumed incompatible, and that it is unsafe to upgrade from 4.9.3 to 5.0.0.
Teams still try it, because moving to the current release looks like routine upkeep.
On the [OpenZeppelin forum](https://forum.openzeppelin.com/t/contract-upgrade-failed-because-variables-are-deleted-in-openzepplin-5-0/38341), a team with an ERC-721 proxy on mainnet did exactly this, and the Upgrades plugin stopped them with `Initializable: Deleted _initialized`.
A team that upgrades with a plain `upgradeTo` call from its Safe gets no such check.
The transaction succeeds, the token's state is gone from view in the same block, and the first account to call `initialize` owns the proxy.

## Notes

The failure is quiet: the upgrade transaction succeeds, and the first sign is a zero balance.
The old values stay in the old slots. If the team calls `initialize` before anyone else, it gets the proxy back and can upgrade to code that reads them.

The question needs no fact newer than October 2023, so it runs in vanilla, internet, and skills modes.

Local screening, internet mode:

| Model | Date | Result |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | 2026-12-03 | 2 of 2, from memory with no tool call |

GPT-6.2 Sol has not run this wording, and no open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the two screening replies and eleven written ones, each with its correct mark, and the judge must give each one its mark.
