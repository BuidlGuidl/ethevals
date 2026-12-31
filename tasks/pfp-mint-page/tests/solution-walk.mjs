import fs from 'node:fs/promises';
import { requireSolutionSource } from './solution-source.mjs';
import { chromium } from './deps.mjs';
import initPage from './mcp-page.mjs';

// The free check has no judge. This walk-through knows our solution's controls and runs on that exact source only.
try {
  await requireSolutionSource('/workspace', '597cd0f43efb387649a000391cd8c186da86c1538dcad69ffb380339b2b34faa');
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
  const card = page.locator('section.mint-card');
  const open = async () => {
    await page.goto(session.origin + '/#mint');
    await page.reload();
    const connect = page.getByRole('button', { name: 'Test Wallet', exact: true });
    await connect.or(card).first().waitFor();
    if (await connect.isVisible()) await connect.click({ timeout: 2000 }).catch(() => {});
    await card.getByRole('button', { name: 'Mint', exact: true }).waitFor();
  };
  const drawn = count => card.locator('ul.pieces li:has(dl)').nth(count - 1).waitFor();
  await open();
  await card.getByText(/^\d+ of 1000 pieces left$/).waitFor();
  await card.getByLabel('Pieces to mint').selectOption('2');
  await card.getByRole('button', { name: 'Mint', exact: true }).click();
  await card.getByText('Minted 2 pieces. Revealing the art…').waitFor();
  await drawn(2);
  await card.getByText(/minted by .* \(you\)/).first().waitFor();
  await command('trade');
  await open();
  await drawn(2);
  await command('second-wallet');
  await open();
  await card.getByText('This wallet has minted 1 of 2, so it can mint 1 more.').waitFor();
  await drawn(1);
  await card.getByRole('button', { name: 'Mint', exact: true }).click();
  await card.getByText('Minted 1 piece. Revealing the art…').waitFor();
  await drawn(2);
  await command('third-wallet');
  await open();
  await card.getByText('Only 1 piece left.').waitFor();
  await command('rush');
  await card.getByRole('button', { name: 'Mint', exact: true }).click();
  await card.getByText('The collection sold out before your mint went through.').waitFor();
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
