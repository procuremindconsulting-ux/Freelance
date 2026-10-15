/* Prova rapida dell'artefatto assemblato in Chromium (senza capability: usa localStorage). */
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const file = process.argv[2];
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + fs.readFileSync(file, 'utf8') + '</body></html>';
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.route('http://app.test/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await p.goto('http://app.test/');
  await p.waitForSelector('#doSetup'); await p.click('#doSetup'); await p.waitForSelector('#goOn'); await p.click('#goOn');
  await p.waitForSelector('.kpis');
  console.log('dashboard vuota ok; stato:', await p.textContent('#saveState'));
  await p.click('.nav button[data-go="menu"]'); await p.click('#view [data-go="import"]'); await p.waitForSelector('#iDemo');
  await p.click('#iDemo'); await p.waitForFunction(() => /esempio caricati/.test(document.getElementById('toastRoot').textContent), null, { timeout: 15000 });
  await p.click('.nav button[data-go="dashboard"]'); await p.waitForSelector('.kpis');
  const t = await p.textContent('#view'); console.log('KPI con dati:', /Compensi maturati/.test(t) && !/Nessuna registrazione/.test(t));
  await p.waitForTimeout(800);
  await p.reload(); await p.waitForSelector('.kpis');
  console.log('dopo reload (persistenza):', !/Nessuna registrazione/.test(await p.textContent('#view')));
  await p.screenshot({ path: process.argv[3] || '/tmp/artifact.png' });
  console.log('errori:', errs);
  await b.close();
})();
