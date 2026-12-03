Our exchange's deposit watcher on Sepolia credits ERC-20 deposits to user deposit addresses. ETH deposits are handled separately by a block scanner that reads transaction values. The token side (ethers v6):

```ts
const TRANSFER = id("Transfer(address,address,uint256)");

const logs = await provider.getLogs({
  fromBlock,
  toBlock,
  topics: [TRANSFER, null, depositTopics], // to = any of our deposit addresses
});

for (const log of logs) {
  const token = SUPPORTED[log.address.toLowerCase()] ?? { symbol: "UNKNOWN", decimals: 18 };
  await ledger.credit(userFor(log.topics[2]), token.symbol, BigInt(log.data), log.transactionHash);
}
```

Since October 2026, the ledger shows an extra `UNKNOWN` credit next to each ETH deposit, for the same amount. Nobody changed the watcher. What's causing it, and what should we change?
