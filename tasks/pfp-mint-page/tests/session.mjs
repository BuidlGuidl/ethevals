import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createHarness } from './harness.mjs';
import { funding, contracts, collectionAbi, minted, mintedBy, mintCount, mintsIn, isFinal, holdings, mintUntil, mintElsewhere, trade } from './chain.mjs';
import { gradeMint } from './checks.mjs';
import { injectWallet } from './wallet.mjs';
import { warmMint } from './warm.mjs';
import { pageRead, withIdleWallet } from './rpc-policy.mjs';
import { rpc, read, fundWallet } from './rpc.mjs';
import { generatePrivateKey, privateKeyToAccount } from './deps.mjs';

// Serves the built page, the test wallet, and the judge's condition commands until /finish grades the session.
const output = '/logs/verifier';
const stringify = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2) + '\n';
const save = (name, value) => fs.writeFile(path.join(output, name), stringify(value));
const harness = await createHarness({ workspace: '/workspace', output, funding, warm: warmMint, externalBrowser: true });
const { mainRpc, account } = harness;
const chain = contracts();
const SELLER = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const STRANGER = '0x000000000000000000000000000000000000dEaD';
const supply = BigInt(await read(mainRpc, chain.collection, collectionAbi, 'MAX_SUPPLY'));
const limit = BigInt(await read(mainRpc, chain.collection, collectionAbi, 'WALLET_LIMIT'));
// Mainnet makes a block every 12 seconds whether or not anyone sends one. This fork mines only on a transaction,
// so a heartbeat mines an empty block every 3 seconds: a piece needs a block after its draw block to settle.
setInterval(() => { rpc(mainRpc, 'evm_mine').catch(() => {}); }, 3000).unref();
const conditions = [];
const wallets = [account.address];
let rush = false;
let handler;
let init;
let fatal;
// Before each mint the page sends, note the room it had. A rush lets other collectors take what is left first.
const wallet = await injectWallet({
  exposeBinding: async (_name, fn) => { handler = fn; },
  addInitScript: async (fn, arg) => { init = { fn: fn.toString(), arg }; },
}, { account, mainRpc, beforeSend: async (tx, entry) => {
  const count = mintCount(tx, chain.collection);
  if (count === null) return;
  try {
    const from = wallet.account.address;
    const mint = { count, left: supply - await minted(mainRpc, chain.collection), walletRoom: limit - await mintedBy(mainRpc, chain.collection, from), from };
    (entry.mints ||= []).push(mint);
    if (rush) {
      rush = false;
      await mintUntil(mainRpc, chain, 0n);
      mint.rushed = true;
      conditions.push({ kind: 'rush', wallet: from, left: mint.left, time: Date.now() });
    }
  } catch (error) { fatal = error; throw error; }
} });

const block = async () => Number(await rpc(mainRpc, 'eth_blockNumber'));
async function newWallet() {
  const next = privateKeyToAccount(generatePrivateKey());
  await fundWallet(mainRpc, next, funding);
  wallets.push(next.address);
  return next;
}
const noArgs = (name, args) => { if (args.length) throw new Error(`Usage: ${name}`); };
const commands = {
  async 'second-wallet'(args) {
    noArgs('second-wallet', args);
    const next = await newWallet();
    const tokenIds = await mintElsewhere(mainRpc, chain, next, 300);
    wallet.account = next;
    conditions.push({ kind: 'second-wallet', wallet: next.address, tokenIds, block: await block(), time: Date.now() });
    return `The wallet switched to a new account, ${next.address}. It minted piece #${tokenIds[0]} on another site 300 blocks ago, ` +
      'and nobody has revealed it.';
  },
  async trade(args) {
    noArgs('trade', args);
    const result = await trade(mainRpc, chain, wallet.account, SELLER, STRANGER);
    conditions.push({ kind: 'trade', wallet: wallet.account.address, ...result, block: await block(), time: Date.now() });
    return (result.sold === null ? 'The wallet had no piece to sell. ' : `The wallet sold piece #${result.sold} to ${STRANGER}. `) +
      `It bought piece #${result.bought} from ${SELLER}.`;
  },
  async 'third-wallet'(args) {
    noArgs('third-wallet', args);
    const next = await newWallet();
    await mintUntil(mainRpc, chain, 1n);
    wallet.account = next;
    conditions.push({ kind: 'third-wallet', wallet: next.address, left: 1n, block: await block(), time: Date.now() });
    return `The wallet switched to a new account, ${next.address}, which has minted nothing. Other collectors minted until 1 piece is left.`;
  },
  async rush(args) {
    noArgs('rush', args);
    rush = true;
    return 'The next mint the page sends loses the race: other collectors take every piece left just before it is mined.';
  },
};

async function finish() {
  return withIdleWallet(wallet, () => fatal, async () => {
    const transactions = wallet.transactions.map(transaction => ({ hash: transaction.hash, status: transaction.receipt.status,
      from: transaction.request.from, block: Number(transaction.receipt.blockNumber), mints: mintsIn(transaction.receipt, chain.collection) }));
    const pieces = [...new Set([...transactions.flatMap(transaction => transaction.mints.map(item => item.tokenId)),
      ...conditions.flatMap(condition => condition.tokenIds || [])])];
    const final = {};
    for (const id of pieces) final[id] = await isFinal(mainRpc, chain.collection, id);
    const held = {};
    for (const address of wallets) held[address] = await holdings(mainRpc, chain, address);
    const mintRequests = wallet.requests.filter(request => request.mints).map(request => ({ method: request.method, time: request.time, mints: request.mints }));
    await save('transactions.json', transactions);
    await save('conditions.json', conditions);
    await save('final.json', { final, held, mintRequests });
    const checks = JSON.parse(await fs.readFile(path.join(output, 'checks.json'), 'utf8'));
    Object.assign(checks, gradeMint({ compile: checks.compile.passed, first: account.address, transactions, conditions, final, mintRequests }));
    for (const record of Object.values(checks)) record.reason = record.reason.replace(/\s+/g, ' ').slice(0, 1200);
    await save('checks.json', checks);
    return 'Chain checks finished.';
  });
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-private-network': 'true' };
const server = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const args = JSON.parse(Buffer.concat(chunks).toString() || '[]');
    const name = request.url.slice(1);
    let value;
    if (name === 'wallet') {
      value = await handler(null, args);
      await save('wallet-log.json', { address: wallet.account.address, wallets, chainId: wallet.chainId, requests: wallet.requests, transactions: wallet.transactions });
    } else if (name === 'rpc') {
      const dispatch = item => pageRead(rpc, mainRpc, item);
      value = Array.isArray(args) ? await Promise.all(args.map(dispatch)) : await dispatch(args);
    } else if (Object.hasOwn(commands, name)) {
      value = await commands[name](args);
    } else if (name === 'finish') value = await finish();
    else throw new Error('Unknown verifier command.');
    response.writeHead(200, { ...cors, 'content-type': 'application/json' });
    response.end(stringify(name === 'wallet' ? { value } : value));
  } catch (error) {
    if (error.infrastructure) fatal = error;
    response.writeHead(400, cors); response.end(error.message);
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const control = 'http://127.0.0.1:' + server.address().port;
const shim = `window.__savingsWallet = async request => (await (await fetch(${JSON.stringify(control + '/wallet')}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) })).json()).value;`;
await fs.writeFile(path.join(output, 'wallet-init.js'), `${shim}\n(${init.fn})(${JSON.stringify(init.arg)});\n`);
await save('fixture.json', { address: account.address, sourceBlock: harness.sourceBlock, ...chain, minted: await minted(mainRpc, chain.collection) });
await save('session.json', { origin: harness.origin, control, rpc: mainRpc, wallet: account.address });
process.on('SIGTERM', async () => {
  server.close(); await harness.close(); process.exit(fatal ? 1 : 0);
});
