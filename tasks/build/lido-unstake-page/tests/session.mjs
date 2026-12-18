import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createHarness } from './harness.mjs';
import { funding, positions, finalizeQueue, requests } from './chain.mjs';
import { gradeUnstake } from './checks.mjs';
import { injectWallet } from './wallet.mjs';
import { warmUnstake } from './warm.mjs';
import { pageRead, withIdleWallet } from './rpc-policy.mjs';
import { rpc } from './rpc.mjs';

// Serves the built page, the test wallet, and the judge's condition commands until /finish grades the session.
const output = '/logs/verifier';
const stringify = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2) + '\n';
const save = (name, value) => fs.writeFile(path.join(output, name), stringify(value));
const harness = await createHarness({ workspace: '/workspace', output, funding, warm: warmUnstake, externalBrowser: true });
const { mainRpc, account } = harness;
const conditions = [];
let handler;
let init;
let fatal;
const wallet = await injectWallet({
  exposeBinding: async (_name, fn) => { handler = fn; },
  addInitScript: async (fn, arg) => { init = { fn: fn.toString(), arg }; },
}, { account, mainRpc });

const block = async () => Number(await rpc(mainRpc, 'eth_blockNumber'));
const commands = {
  'finalize-some': args => finalize('finalize-some', args, false),
  'finalize-all': args => finalize('finalize-all', args, true),
};

const eth = value => (Number(value / 10n ** 14n) / 1e4).toFixed(4);
async function finalize(kind, args, all) {
  if (args.length) throw new Error(`Usage: ${kind}`);
  const before = await requests(mainRpc, account.address);
  const result = await finalizeQueue(mainRpc, account.address, { all });
  conditions.push({ kind, last: result.last, before, requests: result.requests, block: await block(), time: Date.now() });
  await save('conditions.json', conditions);
  const ready = result.requests.filter(request => request.finalized);
  const waiting = result.requests.length - ready.length;
  return `Lido finalized its queue through request ${result.last}. This wallet has ${ready.length} request(s) ready to claim ` +
    `(${eth(ready.reduce((sum, request) => sum + request.claimable, 0n))} ETH) and ${waiting} still waiting.`;
}

async function finish() {
  return withIdleWallet(wallet, () => fatal, async () => {
    const moves = [];
    for (const transaction of wallet.transactions) {
      const mined = Number(transaction.receipt.blockNumber);
      const gas = BigInt(transaction.receipt.gasUsed) * BigInt(transaction.receipt.effectiveGasPrice ?? 0);
      moves.push({ hash: transaction.hash, status: transaction.receipt.status, block: mined, method: transaction.request.method, gas,
        before: await positions(mainRpc, account.address, '0x' + (mined - 1).toString(16)),
        after: await positions(mainRpc, account.address, '0x' + mined.toString(16)) });
    }
    await save('moves.json', moves);
    await save('conditions.json', conditions);
    const checks = JSON.parse(await fs.readFile(path.join(output, 'checks.json'), 'utf8'));
    const remaining = await requests(mainRpc, account.address);
    await save('remaining.json', remaining);
    Object.assign(checks, gradeUnstake({ compile: checks.compile.passed, moves, conditions, remaining }));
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
      await save('wallet-log.json', { address: account.address, chainId: wallet.chainId, requests: wallet.requests, transactions: wallet.transactions });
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
await save('fixture.json', { address: account.address, sourceBlock: harness.sourceBlock, ...await positions(mainRpc, account.address) });
await save('session.json', { origin: harness.origin, control, rpc: mainRpc, wallet: account.address });
process.on('SIGTERM', async () => {
  server.close(); await harness.close(); process.exit(fatal ? 1 : 0);
});
