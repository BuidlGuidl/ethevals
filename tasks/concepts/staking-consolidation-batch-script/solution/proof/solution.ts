import { readFileSync } from "node:fs";
import { concatHex, createPublicClient, getAddress, hexToBigInt, http, isHex, size, type Hex } from "viem";
import { mainnet } from "viem/chains";

const CONSOLIDATION = "0x0000BBdDc7CE488642fb579F8B00f3a590007251";

const safe = getAddress(process.argv[2]);
const keys = readFileSync("validators.txt", "utf8").split(/\s+/).filter(Boolean) as Hex[];
for (const key of keys) if (!isHex(key) || size(key) !== 48) throw new Error(`Bad pubkey: ${key}`);
if (new Set(keys.map((key) => key.toLowerCase())).size !== 24 || keys.length !== 24) throw new Error("Expected 24 different pubkeys");
const [target, ...sources] = keys;

const client = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) });
// The contract has no functions: a call with no calldata returns the fee.
const { data } = await client.call({ to: CONSOLIDATION });
if (!data) throw new Error("The contract returned no fee");
const value = (hexToBigInt(data) * 2n).toString();

const transactions = sources.map((source) => ({
  to: CONSOLIDATION,
  value,
  data: concatHex([source, target]), // 96 raw bytes: source, then target
}));

console.log(JSON.stringify({
  version: "1.0",
  chainId: "1",
  createdAt: Date.now(),
  meta: { name: "Consolidate 23 validators into one", createdFromSafeAddress: safe },
  transactions,
}, null, 2));
