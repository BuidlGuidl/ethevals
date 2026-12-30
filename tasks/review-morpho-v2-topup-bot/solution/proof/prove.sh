#!/bin/bash
# Fork mainnet, compare maxWithdraw on a Morpho V1 vault and a Vault V2, then withdraw from the V2 vault.
set -u
FORK=${1:-https://mainnet.gateway.tenderly.co}
anvil -p 8611 --silent --fork-url "$FORK" --fork-block-number 26544575 & A=$!; trap "kill $A" EXIT; sleep 8
R=http://127.0.0.1:8611
USDC=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
V1=0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB; H1=0x403ee8cf9e4ec03baac04110d5539a585ce9ef81
V2=0xbeef088055857739C12CD3765F20b7679Def0f51; H2=0xe94de076443c72967ac67e059878837fb78cca77
echo "block $(cast block-number -r $R)"
for p in "V1 $V1 $H1" "V2 $V2 $H2"; do set -- $p
  sh=$(cast call -r $R $2 'balanceOf(address)(uint256)' $3 | cut -d' ' -f1)
  echo "$1 $2 holder $3: position $(cast call -r $R $2 'convertToAssets(uint256)(uint256)' $sh | cut -d' ' -f1) USDC units, maxWithdraw $(cast call -r $R $2 'maxWithdraw(address)(uint256)' $3 | cut -d' ' -f1)"
done
cast rpc anvil_impersonateAccount $H2 -r $R >/dev/null; cast rpc anvil_setBalance $H2 0xde0b6b3a7640000 -r $R >/dev/null
before=$(cast call -r $R $USDC 'balanceOf(address)(uint256)' $H2 | cut -d' ' -f1)
st=$(cast send -r $R --unlocked --from $H2 $V2 'withdraw(uint256,address,address)' 10000000000 $H2 $H2 --json | python3 -c "import json,sys;print(json.load(sys.stdin)['status'])")
after=$(cast call -r $R $USDC 'balanceOf(address)(uint256)' $H2 | cut -d' ' -f1)
echo "V2 withdraw(10,000 USDC) by the holder: status $st, USDC received $((after-before))"
