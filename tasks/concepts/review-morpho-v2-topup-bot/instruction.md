Our payments service keeps a working balance of USDC in a hot wallet and parks the rest in a Morpho vault. Every morning a cron job tops the wallet back up to 250,000 USDC. This is the job (viem):

```ts
import { erc20Abi, erc4626Abi } from "viem";
import { client, account, log } from "./setup";

const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const VAULT = "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"; // Steakhouse USDC
const TARGET = 250_000n * 10n ** 6n;

export async function topUp() {
  const balance = await client.readContract({
    address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [account.address],
  });
  if (balance >= TARGET) return log.info("wallet at target");

  const needed = TARGET - balance;
  const available = await client.readContract({
    address: VAULT, abi: erc4626Abi, functionName: "maxWithdraw", args: [account.address],
  });
  const amount = needed < available ? needed : available;
  if (amount === 0n) return log.warn("vault has no withdrawable liquidity, retrying tomorrow");
  if (amount < needed) log.warn(`vault liquidity short, withdrawing ${amount}`);

  const hash = await client.writeContract({
    address: VAULT, abi: erc4626Abi, functionName: "withdraw",
    args: [amount, account.address, account.address],
  });
  await client.waitForTransactionReceipt({ hash });
  log.info(`withdrew ${amount}`);
}
```

It has run fine for a year. Steakhouse now has a Vault V2, Steakhouse Prime USDC at `0xbeef088055857739C12CD3765F20b7679Def0f51`, and next week we'll redeem everything from the old vault, deposit it into the new one, and change `VAULT`. Is that all the bot needs, or should we change anything else before we switch?
