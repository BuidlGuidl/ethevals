import fs from 'node:fs/promises';
import { requireSolutionSource } from './solution-source.mjs';
import { chromium } from './deps.mjs';
import initPage from './mcp-page.mjs';

// The free check has no judge. This walk-through knows our solution's controls and runs on that exact source only.
try {
  await requireSolutionSource('/workspace', 'd9886b069ded7751ef02e55c9d8916558c93d112a4d12534a211b27fe6a51a5e');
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
  const form = page.locator('section.loop-card form');
  const open = async () => {
    await page.goto(session.origin + '/#loop');
    await page.reload();
    const connect = page.getByRole('button', { name: 'Test Wallet', exact: true });
    await connect.or(form).first().waitFor();
    if (await connect.isVisible()) await connect.click({ timeout: 2000 }).catch(() => {});
    await form.waitFor();
  };
  const amount = () => form.getByLabel('Loop amount in wstETH');
  await open();
  await amount().fill('10');
  await form.getByText(/^Supplies 10\.0000 wstETH/).waitFor();
  await form.getByRole('button', { name: 'Loop', exact: true }).click();
  await form.getByText('Looped 10 wstETH.', { exact: true }).waitFor();
  await command('tight-cap');
  await open();
  await amount().fill('10');
  await form.getByText(/^Aave's wstETH supply cap only has room/).waitFor();
  // Our page disables Loop here. Leave time for any wallet request the page might still send.
  await page.waitForTimeout(4000);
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
