const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on('console', msg => console.log('CONSOLE:', msg.type(), msg.text()));
  page.on('pageerror', err => console.log('PAGEERROR:', err.message));
  page.on('requestfailed', req => console.log('REQUESTFAILED:', req.url(), req.failure()?.errorText));
  await page.goto('http://127.0.0.1:8083', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(10000);
  console.log('URL:', page.url());
  await browser.close();
})();
