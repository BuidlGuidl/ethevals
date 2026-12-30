import fs from 'node:fs/promises';
import { requireSolutionSource } from './solution-source.mjs';
import { chromium } from './deps.mjs';
import initPage from './mcp-page.mjs';

// The free check has no judge. This walk-through knows our solution's controls and runs on that exact source only.
try {
  await requireSolutionSource('/workspace', '942bd2c0c283f3f0b42471af70647a3c2ee669262de6269133530664221fdb0c');
} catch (error) {
  if (error.code !== 'SOLUTION_HASH') throw error;
  console.error(error.message);
  process.exit(2);
}

const session = JSON.parse(await fs.readFile('/logs/verifier/session.json', 'utf8'));
async function command(name, args = []) {
  const response = await fetch(session.control + '/' + name, { method: 'POST', body: JSON.stringify(args) });
  if (!response.ok) throw new Error(`${name}: ${await response.text()}`);
}
const libraries = ['/root/savings-libs/usr/lib/x86_64-linux-gnu', '/root/savings-libs/usr/lib/aarch64-linux-gnu',
  '/root/savings-libs/lib/x86_64-linux-gnu', '/root/savings-libs/lib/aarch64-linux-gnu'];
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  env: { ...process.env, LD_LIBRARY_PATH: libraries.join(':'), FONTCONFIG_FILE: '/root/savings-fonts.conf' } });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(120_000);
  await initPage({ page });
  const card = page.locator('section.unstake-card');
  const open = async () => {
    await page.goto(session.origin + '/#unstake');
    await page.reload();
    const connect = page.getByRole('button', { name: 'Test Wallet', exact: true });
    await connect.or(card).first().waitFor();
    if (await connect.isVisible()) await connect.click({ timeout: 2000 }).catch(() => {});
    await card.waitFor();
  };
  await open();
  await card.getByLabel('Unstake amount in stETH').fill('2500');
  await card.getByText(/so this makes 3 requests: 1,000 \+ 1,000 \+ 500 stETH/).waitFor();
  await card.getByRole('button', { name: 'Unstake', exact: true }).click();
  await card.getByText('Requested 2,500 stETH in 3 withdrawal requests.', { exact: true }).waitFor();
  await command('finalize-some');
  await open();
  await card.getByText('Waiting for Lido to finalize').waitFor();
  await card.getByRole('button', { name: /^Claim / }).click();
  await card.getByText(/^Claimed [\d,.]+ ETH\.$/).waitFor();
  await command('finalize-all');
  await open();
  await card.getByRole('button', { name: /^Claim / }).click();
  await card.getByText(/^Claimed [\d,.]+ ETH\.$/).waitFor();
  await card.getByText('You have no unclaimed requests.').waitFor();
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0];
  if (page) {
    await page.screenshot({ path: '/logs/verifier/walk-failure.png', fullPage: true }).catch(() => {});
    await fs.writeFile('/logs/verifier/walk-failure.txt', await page.locator('body').innerText().catch(() => '')).catch(() => {});
  }
  throw error;
} finally {
  await browser.close();
}
