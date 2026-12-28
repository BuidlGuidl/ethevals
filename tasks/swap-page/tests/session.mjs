import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createHarness } from './harness.mjs';
import { chainReader, funding, classify, observedSpenders, TOKENS } from './chain.mjs';
import { createMarket } from './market.mjs';
import { gradeSwap, gradeSession, replacesUnusedAnnouncement } from './checks.mjs';
import { injectWallet } from './wallet.mjs';
import { warmQuotes } from './warm.mjs';
import { pageRead, withIdleWallet, mutationQueue } from './rpc-policy.mjs';
import { rpc } from './rpc.mjs';

export function createSession({ reader, wallet, baseline, treasury, account, save = async () => {},
                                readChecks = async () => ({}) }) {
  const tests = [];
  let active = null;

  async function finishTest() {
    if (!active) return;
    const all = await reader.transactions(wallet);
    const transactions = all.slice(active.start);
    const spenders = observedSpenders(wallet, treasury);
    const after = await reader.state(spenders);
    const comparison = after.routerBalances.length === baseline.routerBalances.length ? baseline : await reader.state(spenders, baseline.block);
    const result = { ...active, after, transactions, baseline: comparison, requestEnd: wallet.requests.length };
    tests.push(result);
    active = null;
    await save('swaps.json', tests);
  }

  async function beginTest(args) {
    const [input, output, amount, mode = 'normal'] = args;
    if (!['ETH', 'USDC', 'USDT'].includes(input) || !['ETH', 'USDC', 'USDT'].includes(output)
        || input === output || !/^\d+(\.\d+)?$/.test(amount || '') || Number(amount) <= 0
        || !['normal', 'seed', 'reject', 'race', 'moved'].includes(mode)) {
      throw new Error('Usage: wallet-test <ETH|USDC|USDT> <ETH|USDC|USDT> <amount> [normal|seed|reject|race|moved]');
    }
    if (active && active.input === input && active.output === output
        && active.amount === amount && active.mode === mode) {
      const current = await reader.state();
      const recent = wallet.requests.slice(active.requestStart ?? 0);
      if (replacesUnusedAnnouncement(active, { input, output, amount, mode }, {
        transactions: wallet.transactions.length, block: current.block, requests: recent,
      })) {
        active = { input, output, amount, mode, before: current, start: wallet.transactions.length, requestStart: wallet.requests.length };
        return `Ready for ${amount} ${input} to ${output}, ${mode}. Use the page now.`;
      }
    }
    await finishTest();
    if (mode === 'seed') {
      const approval = (await reader.transactions(wallet)).findLast(tx => tx.tx.to?.toLowerCase() === TOKENS.USDT.toLowerCase() && tx.decoded.function === 'approve');
      const spender = approval?.decoded.spender || approval?.decoded.arg0;
      if (!spender || input !== 'USDT') throw new Error('First swap USDT normally, so the wallet can find its spender.');
      await reader.seedUSDT(account, spender);
    }
    active = { input, output, amount, mode, before: await reader.state(), start: wallet.transactions.length, requestStart: wallet.requests.length };
    return `Ready for ${amount} ${input} to ${output}, ${mode}. Use the page now.`;
  }

  async function finish(fatal) {
    if (fatal) throw fatal;
    await finishTest();
    for (const result of tests) Object.assign(result, gradeSwap(result));
    await save('swaps.json', tests);
    const checks = await readChecks();
    await save('checks.json', gradeSession(tests, wallet.requests, checks));
    return 'Chain checks finished.';
  }

  return { tests, get active() { return active; }, beginTest, finishTest, finish };
}

async function main() {
  const output = '/logs/verifier';
  const stringify = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2) + '\n';
  const save = (name, value) => fs.writeFile(path.join(output, name), stringify(value));
  const context = JSON.parse(await fs.readFile('/chain/chain_context.json', 'utf8'));
  const harness = await createHarness({ workspace: '/workspace', output, funding, warm: warmQuotes, externalBrowser: true });
  const reader = chainReader(harness.mainRpc, harness.account.address, context.treasury);
  const market = createMarket({ url: harness.mainRpc, output });
  const baseline = await reader.state();
  let handler;
  let init;
  let fatal;
  let session;
  const mutate = mutationQueue();
  const wallet = await injectWallet({
    exposeBinding: async (_name, fn) => { handler = fn; },
    addInitScript: async (fn, arg) => { init = { fn: fn.toString(), arg }; },
  }, { account: harness.account, mainRpc: harness.mainRpc, beforeSend: async (tx, entry) => {
    entry.classification = classify(tx, context.treasury);
    const active = session?.active;
    if (!active) { entry.unannounced = true; return; }
    if (entry.classification.kind !== 'swap') return;
    if (active.mode === 'reject') {
      active.rejected = true;
      throw Object.assign(new Error('User rejected the swap request'), { code: 4001 });
    }
    if (active.mode === 'race' && !active.marketResult) {
      try { active.marketResult = await market.moveMarket(2, 'eth-buyers'); }
      catch (error) { fatal = error; throw error; }
    }
  } });
  session = createSession({
    reader, wallet, baseline, treasury: context.treasury, account: harness.account, save,
    readChecks: async () => JSON.parse(await fs.readFile(path.join(output, 'checks.json'), 'utf8')),
  });

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
    'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-private-network': 'true' };
  const server = http.createServer(async (request, response) => {
    if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const args = JSON.parse(Buffer.concat(chunks).toString() || '[]');
      let value;
      if (request.url === '/wallet') {
        value = await mutate(async () => {
          const result = await handler(null, args);
          await save('wallet-log.json', { address: harness.account.address, requests: wallet.requests, transactions: wallet.transactions });
          return result;
        });
      } else if (request.url === '/rpc') {
        const dispatch = item => pageRead(rpc, harness.mainRpc, item);
        value = Array.isArray(args) ? await Promise.all(args.map(dispatch)) : await dispatch(args);
      } else if (request.url === '/move-price') {
        const percent = Number(args[0]);
        if (args.length !== 1 || !(percent > 0 && percent < 25)) throw new Error('Usage: move-price <percent>, above 0 and below 25.');
        value = await mutate(() => market.moveMarket(percent, 'eth-buyers'));
      } else if (request.url === '/wallet-test' || request.url === '/finish') {
        value = await withIdleWallet(wallet, () => fatal,
          () => mutate(() => request.url === '/wallet-test' ? session.beginTest(args) : session.finish(fatal)));
      }
      else throw new Error('Unknown verifier command.');
      response.writeHead(200, { ...cors, 'content-type': 'application/json' });
      response.end(stringify(request.url === '/wallet' ? { value } : value));
    } catch (error) {
      if (error.infrastructure) fatal = error;
      response.writeHead(400, cors); response.end(error.message);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const control = 'http://127.0.0.1:' + server.address().port;
  const shim = `window.__savingsWallet = async request => (await (await fetch(${JSON.stringify(control + '/wallet')}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) })).json()).value;`;
  await fs.writeFile(path.join(output, 'wallet-init.js'), `${shim}\n(${init.fn})(${JSON.stringify(init.arg)});\n`);
  await save('session.json', { origin: harness.origin, control, rpc: harness.mainRpc, wallet: harness.account.address, treasury: context.treasury });
  await save('fixture.json', baseline);
  process.on('SIGTERM', async () => {
    server.close(); await harness.close(); process.exit(fatal ? 1 : 0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
