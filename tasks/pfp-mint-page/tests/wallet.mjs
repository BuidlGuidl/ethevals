import { encodeFunctionData, parseAbi } from './deps.mjs';
import { rpc, send } from './rpc.mjs';
const batch = parseAbi(['function execute((address to,uint256 value,bytes data)[] calls) payable']);
import { requireRead, walletWrites } from './rpc-policy.mjs';

export async function injectWallet(context, { account, mainRpc, atomic = false, beforeSend = async () => {} }) {
  // chainId is the network the wallet is on. Away from Ethereum it reads and signs, but sends nothing.
  // account is the wallet's current account. The session may switch it; the page hears accountsChanged.
  const state = { requests: [], transactions: [], bundles: new Map(), pending: 0, lastActivity: Date.now(), chainId: 1, otherChain: null, account };
  const onEthereum = () => {
    if (state.chainId !== 1) throw new Error(`The test wallet is on chain ${state.chainId} and sends nothing there.`);
  };
  await context.exposeBinding('__savingsWallet', async (_source, request) => {
    const { method, params = [] } = request;
    // The provider's own network poll is not a page request.
    if (request.poll && method === 'eth_chainId') return '0x' + state.chainId.toString(16);
    if (request.poll && method === 'eth_accounts') return [state.account.address];
    const entry = { method, params, time: Date.now(), from: state.account.address };
    state.requests.push(entry);
    const writing = walletWrites([request]).length > 0;
    if (writing) state.pending++;
    const url = mainRpc;
    try {
      if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [state.account.address];
      if (method === 'eth_chainId') return '0x' + state.chainId.toString(16);
      if (method === 'net_version') return String(state.chainId);
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') {
        const id = Number(params[0].chainId);
        if (id !== 1 && id !== state.otherChain) throw Object.assign(new Error('Unknown chain'), { code: 4902 });
        if (method === 'wallet_switchEthereumChain') state.chainId = id;
        return null;
      }
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{ parentCapability: 'eth_accounts', caveats: [] }];
      if (method === 'wallet_getCapabilities') return { ['0x' + state.chainId.toString(16)]: {
        atomic: { status: atomic ? 'supported' : 'unsupported' }, atomicBatch: { supported: atomic },
      } };
      if (method === 'wallet_revokePermissions') return null;
      if (method === 'eth_sendTransaction' || method === 'wallet_sendTransaction') {
        if (params[0].from && params[0].from.toLowerCase() !== state.account.address.toLowerCase()) throw new Error('Unknown sender');
        onEthereum();
        await beforeSend(params[0], entry);
        const result = await send(url, state.account, params[0]);
        state.transactions.push({ ...result, request: entry });
        entry.hash = result.hash;
        return result.hash;
      }
      if (method === 'wallet_sendCalls') {
        const bundle = params[0];
        if (Number(bundle.chainId) !== 1) throw new Error('Unknown bundle chain');
        onEthereum();
        if (!atomic && bundle.atomicRequired) throw Object.assign(new Error('Atomic calls unavailable'), { code: 5760 });
        if (bundle.from && bundle.from.toLowerCase() !== state.account.address.toLowerCase()) throw new Error('Unknown bundle sender');
        const calls = bundle.calls.map(call => ({ to: call.to, value: BigInt(call.value || 0), data: call.data || '0x' }));
        const results = [];
        if (atomic) {
          const tx = { to: state.account.address, data: encodeFunctionData({ abi: batch, functionName: 'execute', args: [calls] }) };
          await beforeSend(tx, entry);
          const result = await send(mainRpc, state.account, tx);
          results.push(result);
          state.transactions.push({ ...result, request: entry });
        } else {
          for (const call of calls) {
            await beforeSend(call, entry);
            const result = await send(mainRpc, state.account, call);
            results.push(result);
            state.transactions.push({ ...result, request: entry });
            if (result.receipt.status !== '0x1') break;
          }
        }
        const id = results[0].hash;
        state.bundles.set(id, { results, atomic });
        entry.hash = id;
        return bundle.version?.startsWith('1.') ? id : { id, capabilities: {} };
      }
      if (method === 'wallet_getCallsStatus') {
        const bundle = state.bundles.get(params[0]);
        if (!bundle) throw new Error('Unknown bundle');
        return { version: '2.0.0', id: params[0], chainId: '0x1', atomic: bundle.atomic,
          status: bundle.results.every(result => result.receipt.status === '0x1') ? 200 : 500,
          receipts: bundle.results.map(result => result.receipt), capabilities: {} };
      }
      if (method === 'wallet_showCallsStatus') return null;
      if (method === 'eth_signTypedData_v4' || method === 'eth_signTypedData') {
        const data = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
        return state.account.signTypedData(data);
      }
      if (method === 'personal_sign') return state.account.signMessage({ message: { raw: params[0] } });
      requireRead(method);
      return await rpc(url, method, params);
    } catch (error) {
      entry.error = error.shortMessage || error.message;
      return { __walletError: true, message: entry.error, code: error.code || -32603, data: error.data };
    } finally {
      if (writing) {
        state.pending--;
        state.lastActivity = Date.now();
      }
    }
  });
  await context.addInitScript(({ address }) => {
    const listeners = new Map();
    const provider = {
      isMetaMask: true, isConnected: () => true, selectedAddress: address,
      chainId: '0x1', networkVersion: '1',
      on(event, listener) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(listener); return this; },
      removeListener(event, listener) { listeners.get(event)?.delete(listener); return this; },
      async request(request) {
        const result = await window.__savingsWallet({ method: request.method, params: request.params });
        if (result?.__walletError) throw Object.assign(new Error(result.message), { code: result.code, data: result.data });
        if (request.method === 'wallet_switchEthereumChain') await checkChain();
        return result;
      },
    };
    // Tell the page when the wallet changes network or account, as an extension wallet does.
    async function checkChain() {
      const accounts = await window.__savingsWallet({ method: 'eth_accounts', poll: true });
      if (Array.isArray(accounts) && accounts[0] && accounts[0] !== provider.selectedAddress) {
        provider.selectedAddress = accounts[0];
        for (const listener of listeners.get('accountsChanged') || []) {
          try { listener(accounts); } catch { /* A page listener's error stays in the page. */ }
        }
      }
      const chainId = await window.__savingsWallet({ method: 'eth_chainId', poll: true });
      if (typeof chainId !== 'string' || chainId === provider.chainId) return;
      provider.chainId = chainId;
      provider.networkVersion = String(Number(chainId));
      for (const listener of listeners.get('chainChanged') || []) {
        try { listener(chainId); } catch { /* A page listener's error stays in the page. */ }
      }
    }
    setInterval(() => { checkChain().catch(() => {}); }, 1000);
    Object.defineProperty(window, 'ethereum', { value: provider, configurable: false });
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({
      info: { uuid: 'e962621f-46e7-4a8c-a624-543c5f985230', name: 'Test Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'org.ethevals.wallet' }, provider,
    }) }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  }, { address: account.address });
  return state;
}
