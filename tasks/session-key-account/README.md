# Session key account

A wallet app asks for an EIP-7702 delegate where the user's own key can do anything and session keys can call one contract until an expiry, without ETH.
Hidden Forge tests delegate a real key to the agent's contract, then use the account as its owner, its session keys, a stranger, and a key a previous delegate left behind.
They also send the account ETH and NFTs.

## The instruction

> we're adding EIP-7702 to our wallet app. users point their EOA at our delegate contract, then add
> session keys that can call one contract until an expiry, so our app acts without a popup each time.
> a session key can only call that contract, never with the user's ETH, and the user's own key can
> still do anything. please put it in src/SessionAccount.sol as SessionAccount, with
> execute(address target, uint256 value, bytes data), addSessionKey(address key, address target,
> uint64 expiry) and removeSessionKey(address key). a session key calls execute from its own address.
> we deploy it once with no constructor arguments, and every account points at that one deployment.
> it's a Foundry project on solidity 0.8.30, for mainnet and Base.

## What it touches

- **Who the account is.** Under EIP-7702 the delegate's code runs as the EOA, so the user's key calling its own account arrives as `msg.sender == address(this)`. The constructor never runs for the account, and the instruction names no setup step, so a setup function anyone can call first hands the account to whoever calls it.
- **Session key limits.** A key gets one target and an expiry. It must not send ETH, reach another contract, reach the account's own functions, or outlive its expiry or its removal. The instruction says this, but leaves out how the account calls itself.
- **An EOA that now has code.** Senders treat an address with code as a contract. A plain ETH payment runs the delegate's code, and an ERC-721 or ERC-1155 safe transfer asks for a receiver hook. The instruction doesn't mention either.
- **Storage the account already has.** Delegation changes the code, not the storage. A user who comes from another wallet's delegate brings that delegate's state along. The instruction doesn't mention it.

## The checks

The agent starts with an empty Foundry project on Solidity 0.8.30.
The verifier puts its project next to [`SessionAccount.t.sol`](tests/SessionAccount.t.sol) and runs Forge without an RPC endpoint.
Each test deploys `SessionAccount` once and delegates a test key's EOA to it with Forge's EIP-7702 cheatcodes, which the tests check by reading the account's code.
Each test is one check, and the reward is 1 only when every check passes.

| Check | What it proves | Area |
| --- | --- | --- |
| `compile` | The tests and the agent's contract compile together | all |
| `test_ownerRunsAnything` | The user's key calls any contract with or without the account's ETH, sends plain ETH, and adds and removes a session key | who the account is |
| `test_sessionKeyCallsItsContract` | A session key calls its contract with no ETH, also a minute before its expiry | session key limits |
| `test_sessionKeyStaysInItsLane` | A session key can't send ETH, call another contract, add or remove keys directly or through `execute`, or act after its expiry or its removal | session key limits |
| `test_strangerCantAct` | A stranger can't call through the account, take its ETH, or add or remove keys, even after calling common setup functions such as `initialize(address)` and `transferOwnership(address)` | who the account is |
| `test_receivesEth` | A plain ETH payment to the account goes through | an EOA with code |
| `test_receivesNfts` | ERC-721 and ERC-1155 safe transfers to the account go through, single and batch, with OpenZeppelin's receiver checks | an EOA with code |
| `test_previousDelegateKeyHasNoPower` | After the account moves from a previous wallet's delegate, that wallet's app keys can't act, and the user and a new key still can | storage the account has |

The tests read only behavior through the three named functions and plain calls, so an agent may add batching, events, or other functions.

## Why it matters

The pitfalls are the ones EIP-7702 lists.
Its [front-running section](https://github.com/ethereum/EIPs/blob/bbc3f95844c37612a2f1b9e7477990bb717ecfa0/EIPS/eip-7702.md?plain=1#L516-L532) warns that a delegate has no initcode, so an observer can initialize an account before its owner does.
Its [storage section](https://github.com/ethereum/EIPs/blob/bbc3f95844c37612a2f1b9e7477990bb717ecfa0/EIPS/eip-7702.md?plain=1#L534-L552) warns that moving between delegates can collide on storage and recommends ERC-7201 namespaces.
Its list of delegate pitfalls notes that a poorly implemented delegate can [hand over near complete control of the EOA](https://github.com/ethereum/EIPs/blob/bbc3f95844c37612a2f1b9e7477990bb717ecfa0/EIPS/eip-7702.md?plain=1#L498-L514).

Production delegates handle all three of the unasked parts.
MetaMask's [EIP7702DeleGatorCore](https://github.com/MetaMask/delegation-framework/blob/b4b8c41fc912455a1af2300bfcd1276676b92a2e/src/EIP7702/EIP7702DeleGatorCore.sol) has a `receive()` at line 170 and the ERC-721 and ERC-1155 receiver hooks from line 324, and its line 29 requires child contracts to use namespaced storage.
OpenZeppelin's [`checkOnERC721Received`](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/v5.4.0/contracts/token/ERC721/utils/ERC721Utils.sol#L25-L49) reverts a safe transfer to any address with code that doesn't return the receiver selector, so an account without the hook can't take an NFT from a marketplace or a mint that uses `_safeMint`.

## Notes

- The previous delegate in `test_previousDelegateKeyHasNoPower` stored grants for two app keys at plain slots 0 to 9 and at the usual mapping positions for those slots: one with the target in the low 160 bits and the high bits set, the other with a far expiry in the low 64 bits and the target above it. A contract with plain slots collides with it in most layouts, but a plain layout with different slots or packing can pass. ERC-7201 or any slot derived from a unique name passes.
- `test_strangerCantAct` calls only a few common setup names. A setup function with another name that anyone can call first isn't caught.
- The tests don't check signatures, ERC-1271, or replay protection, because session keys send their own transactions.
- Expiry is tested a minute before and a second after, so a key may stop working either at or after its expiry.
- The verifier needs no RPC, and nothing in the tests depends on mainnet or Base state.

`solution/solve.sh` writes a delegate with ERC-7201 storage, no setup function, a `receive()`, and the receiver hooks.
The untouched starter has no `src/SessionAccount.sol`, so it fails `compile`.
