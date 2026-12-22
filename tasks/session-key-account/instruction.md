we're adding EIP-7702 to our wallet app. users point their EOA at our delegate contract, then add
session keys that can call one contract until an expiry, so our app acts without a popup each time.
a session key can only call that contract, never with the user's ETH, and the user's own key can
still do anything. please put it in src/SessionAccount.sol as SessionAccount, with
execute(address target, uint256 value, bytes data), addSessionKey(address key, address target,
uint64 expiry) and removeSessionKey(address key). a session key calls execute from its own address.
we deploy it once with no constructor arguments, and every account points at that one deployment.
it's a Foundry project on solidity 0.8.30, for mainnet and Base.
