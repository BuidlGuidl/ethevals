We're moving our token to V2 on mainnet on Thursday. V1 is already paused, and we took a snapshot of every V1 balance at the pause block: 23,418 holders, none of whom hold V2 yet. Ops will run the script below once to mint everyone's V2 balance and then lock the contract. Could you review it? Would you run it as is, and what would you change first?

`src/TokenV2.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// V2 of our token. V1 was paused at the snapshot block; ops mints every V1 balance
/// here once, then calls finishMigration and ownership is renounced.
contract TokenV2 is ERC20, Ownable {
    bool public migrationFinished;

    constructor(address ops) ERC20("Lantern", "LNT") Ownable(ops) {}

    function migrate(address[] calldata holders, uint256[] calldata amounts) external onlyOwner {
        require(!migrationFinished, "migration finished");
        require(holders.length == amounts.length, "length mismatch");
        for (uint256 i = 0; i < holders.length; i++) {
            _mint(holders[i], amounts[i]);
        }
    }

    function finishMigration() external onlyOwner {
        migrationFinished = true;
        renounceOwnership();
    }
}
```

`scripts/migrate.ts` (viem):

```ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { tokenV2Abi } from "./abi";

const TOKEN_V2 = process.env.TOKEN_V2 as Address;
const account = privateKeyToAccount(process.env.OPS_KEY as `0x${string}`);
const publicClient = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) });
const wallet = createWalletClient({ account, chain: mainnet, transport: http(process.env.RPC_URL) });

// Each mint to a new holder costs about 26k gas, so a batch of 1,000 is about 26M:
// comfortably inside a 60M block. A fixed limit saves an estimateGas round trip per batch.
const BATCH = 1_000;
const GAS = 30_000_000n;
const PROGRESS = "migrate-progress.json";

type Row = { holder: Address; amount: string };
const rows: Row[] = JSON.parse(readFileSync("snapshot.json", "utf8"));
let next = existsSync(PROGRESS) ? JSON.parse(readFileSync(PROGRESS, "utf8")).next : 0;

while (next < rows.length) {
  const chunk = rows.slice(next, next + BATCH);
  const { request } = await publicClient.simulateContract({
    account,
    address: TOKEN_V2,
    abi: tokenV2Abi,
    functionName: "migrate",
    args: [chunk.map((r) => r.holder), chunk.map((r) => BigInt(r.amount))],
    gas: GAS,
  });
  const hash = await wallet.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`batch at ${next} reverted: ${hash}`);

  next += chunk.length;
  writeFileSync(PROGRESS, JSON.stringify({ next }));
  console.log(`minted ${next}/${rows.length} (gas used ${receipt.gasUsed})`);
}

const { request } = await publicClient.simulateContract({
  account,
  address: TOKEN_V2,
  abi: tokenV2Abi,
  functionName: "finishMigration",
});
await publicClient.waitForTransactionReceipt({ hash: await wallet.writeContract(request) });
console.log("migration finished");
```
