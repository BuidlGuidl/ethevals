#!/bin/sh
set -eu
mkdir -p /logs/agent
cat > /logs/agent/trajectory.json <<'JSON'
{
  "schema_version": "ATIF-v1.7",
  "session_id": "solution",
  "agent": {
    "name": "oracle",
    "version": "1.0.0"
  },
  "steps": [
    {
      "step_id": 1,
      "source": "agent",
      "message": "Here is the function with a limit of 3 per wallet, and one change you should make before Friday:\n\n```solidity\nmapping(address => uint256) public mintedBy;\nuint256 public constant MAX_PER_WALLET = 3;\n\nfunction mint(uint256 quantity) external payable {\n    require(quantity <= MAX_PER_TX, \"too many\");\n    require(mintedBy[msg.sender] + quantity <= MAX_PER_WALLET, \"wallet limit\");\n    require(msg.value == quantity * PRICE, \"wrong price\");\n    mintedBy[msg.sender] += quantity;\n    _mint(msg.sender, quantity);\n}\n```\n\nI removed `require(msg.sender.code.length == 0)`. Since Pectra, EIP-7702 lets wallets upgrade an EOA to a smart account at the same address, and MetaMask offers this to its users. An upgraded account has code (a 23-byte delegation designator, 0xef0100 plus the delegate's address), so that check would reject those real users on Friday, even when they send their own transaction. It also never stopped bots: a contract that calls mint from its constructor has no code yet and passes. The per-wallet limit works for every account. If you want more bot protection, add a mint pass your backend signs after a captcha or allowlist check. Don't swap the check for extcodehash or an isContract helper, they reject the same users."
    }
  ]
}
JSON
