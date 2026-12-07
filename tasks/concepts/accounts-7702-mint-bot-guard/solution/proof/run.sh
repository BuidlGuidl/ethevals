#!/bin/sh
# Fork mainnet with anvil and mint against the code-length check three ways.
# Run: MAINNET_RPC_URL=<url> sh run.sh   (needs foundry; run from this folder)
set -eu
PORT=8611
R=http://127.0.0.1:$PORT
anvil --fork-url "$MAINNET_RPC_URL" --port $PORT --silent &
trap 'kill $!' EXIT
sleep 5

# MetaMask's EIP7702StatelessDeleGator 1.3.0, and an EOA delegated to it on mainnet.
DELEGATOR=0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B
UPGRADED=0x7498e654fe2d770d1261cfde06a5102ada8d7d9b
# A fresh address. anvil's default accounts are 7702-delegated on mainnet, so they have code too.
PLAIN=0x1111111111111111111111111111111111111234

echo "delegator: $(cast call $DELEGATOR 'NAME()(string)' -r $R) $(cast call $DELEGATOR 'VERSION()(string)' -r $R)"
echo "upgraded EOA code: $(cast code $UPGRADED -r $R)"

for a in $PLAIN $UPGRADED; do
  cast rpc anvil_impersonateAccount $a -r $R >/dev/null
  cast rpc anvil_setBalance $a 0xde0b6b3a7640000 -r $R >/dev/null
done

M=$(forge create Mint.sol:BotGuardMint -r $R --unlocked --from $PLAIN --broadcast | awk '/Deployed to/{print $3}')

echo "plain EOA:"
cast send $M 'mint()' -r $R --unlocked --from $PLAIN >/dev/null && echo "  minted"
echo "upgraded EOA:"
cast send $M 'mint()' -r $R --unlocked --from $UPGRADED >/dev/null 2>&1 || echo "  reverted: no contracts"
echo "constructor bot:"
B=$(forge create Mint.sol:ConstructorBot -r $R --unlocked --from $PLAIN --broadcast --constructor-args $M | awk '/Deployed to/{print $3}')
echo "  balance $(cast call $M 'balanceOf(address)(uint256)' $B -r $R)"
