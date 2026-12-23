We're adding EIP-7702 to our wallet app. Users point their EOA at our delegate contract, then add
session keys that can call one contract until an expiry, so our app can act without a popup each
time. A session key can only call that contract, never with the user's ETH, and it calls `execute`
from its own address. The user's own key can still do anything. Our wallet app already talks to the
delegate through `src/interfaces/ISessionAccount.sol`. Put the contract in `src/SessionAccount.sol`
as `SessionAccount`. We deploy it once with no constructor arguments, and every account points at
that one deployment. It's a Foundry project on Solidity 0.8.30, for mainnet and Base.
