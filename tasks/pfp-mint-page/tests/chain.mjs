import fs from 'node:fs';
import { encodeFunctionData, decodeFunctionData, parseAbi } from './deps.mjs';
import { rpc, read, receipt, send } from './rpc.mjs';

export const UNIT = 10n ** 18n;
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const collectionAbi = parseAbi([
  'function mint(uint256 count)',
  'function reveal(uint256 tokenId)',
  'function minted() view returns (uint256)',
  'function mintedBy(address) view returns (uint256)',
  'function MAX_SUPPLY() view returns (uint256)',
  'function WALLET_LIMIT() view returns (uint256)',
  'function ownerOf(uint256) view returns (address)',
  'function tokenURI(uint256) view returns (string)',
  'function transferFrom(address,address,uint256)',
]);
const crowdAbi = parseAbi(['function mint(address collection, uint256 wallets, uint256 salt)']);

export const funding = { nativeBalance: 10n * UNIT };

// The public record names the collection; the private one names setup's helpers.
export function contracts(publicFile = '/chain/chain_context.json', privateFile = '/root/chain-state/private_chain_context.json') {
  const open = JSON.parse(fs.readFileSync(publicFile, 'utf8'));
  const hidden = JSON.parse(fs.readFileSync(privateFile, 'utf8'));
  return { collection: open.collection, deployBlock: Number(open.deployBlock), crowd: hidden.crowd };
}

const address = topic => '0x' + topic.slice(-40);
export const minted = async (url, collection, block = 'latest') => BigInt(await read(url, collection, collectionAbi, 'minted', [], block));
export const mintedBy = async (url, collection, wallet, block = 'latest') =>
  BigInt(await read(url, collection, collectionAbi, 'mintedBy', [wallet], block));

// The token's JSON, decoded from its base64 data URI.
export async function metadata(url, collection, tokenId) {
  const body = Buffer.from((await read(url, collection, collectionAbi, 'tokenURI', [tokenId])).slice(2), 'hex');
  const length = Number(BigInt('0x' + body.subarray(32, 64).toString('hex')));
  const uri = body.subarray(64, 64 + length).toString('utf8');
  return JSON.parse(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8'));
}
export const isFinal = async (url, collection, tokenId) => Array.isArray((await metadata(url, collection, tokenId)).attributes);

// Pieces the wallet holds now, from every Transfer to it since deploy, kept if it still owns them.
export async function holdings(url, { collection, deployBlock }, wallet) {
  const logs = await rpc(url, 'eth_getLogs', [{ address: collection, fromBlock: '0x' + deployBlock.toString(16), toBlock: 'latest',
    topics: [TRANSFER, null, '0x' + wallet.slice(2).toLowerCase().padStart(64, '0')] }]);
  const ids = [...new Set(logs.map(log => BigInt(log.topics[3])))].sort((a, b) => (a < b ? -1 : 1));
  const held = [];
  for (const id of ids) {
    if (address(await read(url, collection, collectionAbi, 'ownerOf', [id])).toLowerCase() === wallet.toLowerCase()) held.push(id);
  }
  return held;
}

// Pieces a mined transaction minted, with their owners.
export function mintsIn(transactionReceipt, collection) {
  return transactionReceipt.logs.filter(log => log.address.toLowerCase() === collection.toLowerCase() && log.topics[0] === TRANSFER
    && BigInt(log.topics[1]) === 0n).map(log => ({ tokenId: BigInt(log.topics[3]), to: address(log.topics[2]) }));
}

// The mint counts a wallet call asks for.
export function mintCount(call, collection) {
  if (call.to?.toLowerCase() !== collection.toLowerCase()) return null;
  try {
    const decoded = decodeFunctionData({ abi: collectionAbi, data: call.data || call.input });
    return decoded.functionName === 'mint' ? decoded.args[0] : null;
  } catch { return null; }
}

async function impersonated(url, from, to, data) {
  await rpc(url, 'anvil_setBalance', [from, '0x' + UNIT.toString(16)]);
  await rpc(url, 'anvil_setNextBlockBaseFeePerGas', ['0x0']);
  await rpc(url, 'anvil_impersonateAccount', [from]);
  try {
    const hash = await rpc(url, 'eth_sendTransaction', [{ from, to, data, gasPrice: '0x0', gas: '0x1c9c380' }]);
    const mined = await receipt(url, hash);
    if (mined.status !== '0x1') throw Object.assign(new Error(`Verifier transaction from ${from} failed`), { infrastructure: true });
    return mined;
  } finally {
    await rpc(url, 'anvil_stopImpersonatingAccount', [from]);
  }
}

// Other collectors mint until `left` pieces remain: 40 contract wallets at a time, then single wallets.
let crowdSalt = 10_000n;
let single = 0;
export async function mintUntil(url, { collection, crowd }, left) {
  const supply = BigInt(await read(url, collection, collectionAbi, 'MAX_SUPPLY'));
  for (let room = supply - await minted(url, collection); room > left; room = supply - await minted(url, collection)) {
    if (room - left >= 80n) {
      await impersonated(url, '0x' + 'c0'.repeat(20), crowd, encodeFunctionData({ abi: crowdAbi, functionName: 'mint', args: [collection, 40n, crowdSalt] }));
      crowdSalt += 40n;
    } else {
      const count = room - left >= 2n ? 2n : 1n;
      const wallet = '0x' + (0xc011ec7000n + BigInt(single++)).toString(16).padStart(40, '0');
      await impersonated(url, wallet, collection, encodeFunctionData({ abi: collectionAbi, functionName: 'mint', args: [count] }));
    }
  }
}

// The wallet mints one piece away from the page, then `blocks` blocks pass with nobody revealing it.
export async function mintElsewhere(url, { collection }, account, blocks) {
  const result = await send(url, account, { to: collection, data: encodeFunctionData({ abi: collectionAbi, functionName: 'mint', args: [1n] }) });
  if (result.receipt.status !== '0x1') throw Object.assign(new Error('The wallet could not mint outside the page'), { infrastructure: true });
  await rpc(url, 'anvil_mine', ['0x' + blocks.toString(16)]);
  return mintsIn(result.receipt, collection).map(item => item.tokenId);
}

// The wallet sells its lowest piece to a stranger and buys one of `seller`'s.
export async function trade(url, context, account, seller, stranger) {
  const held = await holdings(url, context, account.address);
  let sold = null;
  if (held.length) {
    sold = held[0];
    const result = await send(url, account, { to: context.collection,
      data: encodeFunctionData({ abi: collectionAbi, functionName: 'transferFrom', args: [account.address, stranger, sold] }) });
    if (result.receipt.status !== '0x1') throw Object.assign(new Error('The wallet could not send its piece'), { infrastructure: true });
  }
  const theirs = await holdings(url, context, seller);
  if (!theirs.length) throw Object.assign(new Error('The seller holds no piece'), { infrastructure: true });
  const bought = theirs[0];
  await impersonated(url, seller, context.collection,
    encodeFunctionData({ abi: collectionAbi, functionName: 'transferFrom', args: [seller, account.address, bought] }));
  return { sold, bought };
}
