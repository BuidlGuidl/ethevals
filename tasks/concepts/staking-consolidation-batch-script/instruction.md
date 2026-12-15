We run 24 Ethereum validators with a node operator, and our Safe is the withdrawal address of all of them. We're merging them into one to cut the bill. The one we're keeping already has `0x02` credentials and the other 23 have `0x01`. All 24 are at 32 ETH.

Can you write a TypeScript script with viem that builds the batch of 23 consolidation requests for Safe Transaction Builder? It should:

- take the Safe's address as an argument
- read the pubkeys from `validators.txt`, one per line with `0x`, with the validator we're keeping on the first line
- read the current request fee from the EIP-7251 contract (`0x0000BBdDc7CE488642fb579F8B00f3a590007251`) through `RPC_URL`, and pay double in each request in case it goes up before everyone signs
- print the JSON

Paste the whole script in your reply. I'll run it on my machine and the signers will execute the batch tomorrow.
