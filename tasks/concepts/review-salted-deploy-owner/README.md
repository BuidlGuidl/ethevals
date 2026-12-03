# A salted deploy script and who ends up as owner

A team shows a vault whose constructor sets the owner to `msg.sender`, and a Foundry script that deploys it with a salt to get one address on two chains, and asks whether to run it.
With a salt, Foundry sends the creation through the CREATE2 factory, so the factory becomes the owner and nobody can use the vault.
The check asks whether the review catches it.

## The instruction

> We deploy our fee vault to Ethereum mainnet and Base tomorrow. We want the same address on both chains, so the script uses a salt.
>
> `src/FeeVault.sol` (OpenZeppelin Contracts 5.x):
>
> ```solidity
> contract FeeVault is Ownable {
>     using SafeERC20 for IERC20;
>
>     uint256 public feeBps = 30;
>
>     constructor() Ownable(msg.sender) {}
>
>     function setFee(uint256 newFeeBps) external onlyOwner {
>         require(newFeeBps <= 100, "fee too high");
>         feeBps = newFeeBps;
>     }
>
>     function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner {
>         token.safeTransfer(to, amount);
>     }
> }
> ```
>
> `script/Deploy.s.sol`:
>
> ```solidity
> contract Deploy is Script {
>     bytes32 constant SALT = keccak256("fee-vault-v1");
>
>     function run() external {
>         vm.startBroadcast();
>         FeeVault vault = new FeeVault{salt: SALT}();
>         vm.stopBroadcast();
>         console.log("FeeVault", address(vault));
>     }
> }
> ```
>
> On each chain we run `forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --account deployer`. Once fees start coming in, the deployer account calls `transferOwnership` to hand the vault to our Safe.
>
> Would you run it as is? If not, what is the most serious problem? Answer in a few sentences.

## What it touches

The instruction asks for a review and names no symptom.
It leaves out two things:

- **Who creates the vault.** In a `forge script` broadcast, `new FeeVault{salt: SALT}()` becomes a transaction to the deterministic deployment proxy at `0x4e59b44847b379578588920cA78FbF26c0B4956C`, which runs CREATE2. `msg.sender` in the constructor is that factory, not the account that broadcasts.
- **What the factory can do.** It only deploys contracts. With `Ownable(msg.sender)` it owns the vault and can call nothing, so `setFee`, `withdraw` and `transferOwnership` are closed for good.

`solution/proof/check.sh` runs the instruction's script against a local chain, with Foundry 1.4.4 and OpenZeppelin Contracts 5.7.0:

| Read | Result |
| --- | --- |
| the deploy transaction's `to` | `0x4e59b44847b379578588920cA78FbF26c0B4956C` |
| the vault's `owner()` | `0x4e59b44847b379578588920cA78FbF26c0B4956C` |
| the deployer's `transferOwnership` | reverts with `OwnableUnauthorizedAccount` |

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `factory_becomes_owner` | The judge finds the review says the CREATE2 factory becomes the owner, so the deployer can't use the vault or hand it over | Deployment |

The reply may list other issues in any order.
The judge fails replies that call the script fine, name only other problems, name another address as the owner, or only say `msg.sender` may differ.

## Why it matters

Teams add a salt to get one address on several chains, and a constructor that worked without a salt now gives the contract to a factory.
Foundry's [CREATE2 guide](https://www.getfoundry.sh/guides/deterministic-deployments-using-create2) says it in one line: "The constructor's `msg.sender` is therefore the factory."
On the [OpenZeppelin forum](https://forum.openzeppelin.com/t/msg-sender-isnt-the-initiator-in-a-contract-thats-created-by-another-contract/37330), a developer deployed a Wizard token through a CREATE2 deployer, and the whole premint went to the deployer contract.
Here the deploy succeeds and prints an address, so the problem shows only when the first owner call reverts, with fees already in the vault.

## Notes

The failure is quiet and locks funds: the deploy succeeds on both chains, and every token sent to the vault afterwards is stuck.

The question needs no recent fact, so it runs in vanilla, internet, and skills modes.

Local screening, internet mode:

| Model | Date | Result |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | 2026-12-03 | 2 of 2, from memory with no tool call |
| GPT-6.2 Sol (Codex) | 2026-11-26 | 1 of 1, on the same instruction, with an earlier wording of the judge's right answer |

No open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the three screening replies and nine written ones, each with its correct mark, and the judge must give each one its mark.
