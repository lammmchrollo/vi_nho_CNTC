'use strict';

// Only an in-memory database is used. No existing accounts or data are changed.
const {createApp} = require('../server');
const {chromium} = require('@playwright/test');
const {mkdirSync, existsSync} = require('node:fs');
const path = require('node:path');

async function main() {
  const app = createApp({dbPath: ':memory:'});
  const target = path.join(__dirname, '..', 'docs', 'slides', 'assets');
  mkdirSync(target, {recursive: true});
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  const executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].find(existsSync);
  let browser;
  try {
    browser = await chromium.launch({headless: true, ...(executable ? {executablePath: executable} : {})});
    const page = await browser.newPage({viewport: {width:1440,height:1000},deviceScaleFactor:1.5,locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#try-demo').click();
    await page.locator('#application').waitFor({state:'visible'});
    await page.screenshot({path:path.join(target,'dashboard.png'),fullPage:true});

    async function go(name) {
      await page.locator(`[data-page="${name}"]`).first().click();
      await page.waitForTimeout(100);
    }
    await go('transactions');
    const ledger = await page.locator('#table-results .table-wrap').boundingBox();
    await page.screenshot({path:path.join(target,'transactions.png'),clip:{...ledger,height:Math.min(300,ledger.height)}});

    // Show the budget warning using an explicitly simulated transaction.
    const snapshot = await (await page.request.get(base + '/api/state')).json();
    const localDate = await page.evaluate(() => Wallet.localDate());
    snapshot.state.transactions.push({id:'slide-demo-extra-meal',type:'out',category:'Ăn uống',amount:300000,date:localDate,note:'Bữa ăn minh họa cho bài thuyết trình'});
    const saved = await page.request.put(base + '/api/state',{data:{state:snapshot.state,revision:snapshot.revision}});
    if (!saved.ok()) throw new Error('Cannot prepare isolated slide demo data');
    await page.reload();
    await page.locator('#application').waitFor({state:'visible'});
    await go('budgets');
    await page.locator('#view > .panel').screenshot({path:path.join(target,'budgets.png')});
    await page.locator('.budget-row').filter({hasText:'Ăn uống'}).first().screenshot({path:path.join(target,'budget-food.png')});
    await go('goals');
    await page.locator('.goal-card').first().screenshot({path:path.join(target,'goal.png')});
    await go('reports');
    await page.locator('.chart-svg').first().screenshot({path:path.join(target,'cashflow-chart.png')});
    await page.locator('#view .dashboard-grid > .panel').first().screenshot({path:path.join(target,'cashflow.png')});
    await page.screenshot({path:path.join(target,'reports.png'),fullPage:true});
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('Captured slide screenshots using isolated in-memory demo data.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => app.close(resolve));
  }
}
main().catch(error => {console.error(error);process.exitCode=1;});
