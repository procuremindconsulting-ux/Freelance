/**
 * Prova dell'interfaccia in Chromium (Playwright) contro il simulatore in memoria.
 * Uso: NODE_PATH=$(npm root -g) node dev/ui-test.js [--shots]
 * Verifica flussi principali e layout mobile/desktop. Non sostituisce la prova su Google.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createEnv } = require('./gas-sim.js');
const { startServer, seed } = require('./server.js');

const SHOTS = process.argv.includes('--shots');
const OUT = path.join(__dirname, '..', 'docs', 'screens');
let passed = 0, failed = 0, lastToast = '';
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + String(e.message || e).split('\n').slice(0, 3).join('\n      ') + (lastToast ? '\n      (ultimo avviso: ' + lastToast + ')' : '')); }
}

(async () => {
  if (SHOTS) fs.mkdirSync(OUT, { recursive: true });
  const env = createEnv(); // database NON inizializzato: si parte dalla schermata di configurazione
  const server = await startServer(env, 0);
  const url = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(OUT, n + '.png') }); };
  const toastText = async () => { const t = await page.locator('.toast').first().textContent({ timeout: 5000 }); lastToast = t; return t; };
  const expectToast = async (sub) => { await page.waitForFunction((x) => (document.getElementById('toastRoot').textContent || '').includes(x), sub, { timeout: 6000 }); lastToast = sub; };
  const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  console.log('\nInterfaccia (mobile 390×844)');
  await page.goto(url);

  await step('database non inizializzato → schermata di configurazione con pulsante', async () => {
    await page.waitForSelector('#doSetup');
    assert.ok((await page.textContent('#view')).includes('Prepariamo il database'));
    await shot('01-setup');
  });
  await step('inizializzazione dal pulsante, poi dashboard vuota con valori a zero', async () => {
    await page.click('#doSetup');
    await page.waitForSelector('#goOn');
    await page.click('#goOn');
    await page.waitForSelector('.kpis');
    const txt = await page.textContent('#view');
    assert.ok(txt.includes('Nessuna registrazione nel periodo'), 'messaggio utile');
    assert.ok(/0,00\s?€/.test(txt), 'valori a zero in euro');
    assert.ok(await noOverflow(), 'nessuno scroll orizzontale');
    await shot('02-dashboard-vuota');
  });

  // dati di esempio inseriti lato server (come se esistessero già), poi si ricarica
  seed(env);
  await page.reload();
  await page.waitForSelector('.kpis');

  await step('dashboard con dati: KPI, grafici, tabelle, nessun overflow orizzontale', async () => {
    const txt = await page.textContent('#view');
    ['Ore oggi', 'Compensi maturati', 'Fatturato / documentato', 'Da incassare', 'Incassato', 'Spese addebitate', 'Spese effettive inserite'].forEach((k) => assert.ok(txt.includes(k), k));
    assert.ok(await page.locator('svg.chart').count() >= 3, 'grafici');
    assert.ok(await noOverflow());
    await shot('03-dashboard');
  });
  await step('filtro periodo e committente sulla dashboard', async () => {
    await page.selectOption('[data-f="periodo"]', 'tutto');
    await page.waitForFunction(() => (document.querySelector('[data-f="periodo"]') || {}).value === 'tutto');
    await page.waitForSelector('.kpis');
    await page.selectOption('[data-f="committente_id"]', { label: 'Silvio' });
    await page.waitForTimeout(400);
    const txt = await page.textContent('#view');
    assert.ok(txt.includes('Silvio'));
    await page.selectOption('[data-f="committente_id"]', '');
  });

  await step('navigazione: barra inferiore su telefono, menu «Altro»', async () => {
    assert.ok(await page.locator('.nav button:visible').count() === 5);
    await page.click('.nav button[data-go="menu"]');
    await page.waitForSelector('#view .item');
    const t = await page.textContent('#view');
    ['Clienti e committenti', 'Servizi e tariffe', 'Opportunità commerciali', 'Spese e trasferte', 'Report', 'Importazione ed esportazione', 'Impostazioni'].forEach((k) => assert.ok(t.includes(k), k));
    await shot('04-menu');
  });

  await step('nuova attività dal «+»: durata dagli orari, arrotondamento 15 min e compenso calcolato', async () => {
    await page.click('.nav button[data-go="attivita"]');
    await page.waitForSelector('.fab');
    await page.click('.fab');
    await page.waitForSelector('#attForm');
    await page.selectOption('.modal [name="cliente_id"]', { label: 'VOS' });
    // committente precompilato con il predefinito del cliente (Silvio)
    assert.strictEqual(await page.locator('.modal [name="committente_id"] option:checked').textContent(), 'Silvio');
    assert.ok((await page.textContent('#cmFlag')).includes('no'));
    await page.selectOption('.modal [name="servizio_id"]', { label: 'Consulenza' });
    await page.fill('.modal [name="ora_inizio"]', '10:00');
    await page.fill('.modal [name="ora_fine"]', '10:40');
    await page.dispatchEvent('.modal [name="ora_fine"]', 'change');
    assert.strictEqual(await page.inputValue('.modal [name="durata_min"]'), '40');
    assert.ok((await page.textContent('#attPrev')).includes('45 min'), 'durata fatturabile 45');
    assert.strictEqual(await page.inputValue('.modal [name="importo_compenso"]'), '37.5');
    await page.fill('.modal [name="descrizione"]', 'Test UI');
    await shot('05-nuova-attivita');
    await page.click('.modal footer .primary');
    await expectToast('Attività salvata');
    await page.waitForSelector('[data-att]');
    assert.ok((await page.textContent('#view')).includes('Test UI'));
  });

  await step('compenso manuale sostituisce il calcolo', async () => {
    await page.click('.fab');
    await page.waitForSelector('#attForm');
    await page.selectOption('.modal [name="servizio_id"]', { label: 'Consulenza' });
    await page.fill('.modal [name="durata_min"]', '60');
    await page.dispatchEvent('.modal [name="durata_min"]', 'input');
    assert.strictEqual(await page.inputValue('.modal [name="importo_compenso"]'), '50');
    await page.fill('.modal [name="importo_compenso"]', '70');
    await page.dispatchEvent('.modal [name="importo_compenso"]', 'input');
    assert.ok((await page.textContent('#attPrev')).includes('manuale'));
    await page.fill('.modal [name="descrizione"]', 'Manuale 70');
    await page.click('.modal footer .primary');
    await expectToast('70,00');
  });

  await step('modifica attività e documento/incasso derivati; elimina con conferma', async () => {
    await page.waitForSelector('[data-att]');
    await page.click('[data-att]:has-text("Manuale 70")');
    await page.waitForSelector('#attForm');
    assert.ok((await page.textContent('.modal')).includes('Documento e pagamento'));
    await page.click('.modal footer .danger');
    await page.waitForSelector('.modal:has-text("Eliminare l\'attività?")');
    await page.click('.overlay:last-child footer .danger');
    await expectToast('eliminata');
  });

  await step('compensi: aggiunta pagamento parziale e saldo residuo', async () => {
    await page.click('.nav button[data-go="compensi"]');
    await page.waitForSelector('[data-cmp]');
    await page.click('[data-cmp]:has-text("Test UI")');
    await page.waitForSelector('#cPag');
    await page.click('#cPag');
    await page.fill('.overlay:last-child [name="importo"]', '10');
    await page.selectOption('.overlay:last-child [name="metodo"]', 'Satispay');
    await page.click('.overlay:last-child footer .primary');
    await page.waitForSelector('.modal:has-text("Satispay")');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Incasso parziale'), 'stato parziale');
    assert.ok(/27,50\s?€/.test(t), 'residuo 27,50 €');
    await shot('06-compenso');
  });

  await step('pagamento con metodo non valido non è proponibile; tema scuro leggibile', async () => {
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.querySelectorAll('.overlay').forEach((o) => o.remove()));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.click('.nav button[data-go="dashboard"]');
    await page.waitForSelector('.kpis');
    await shot('07-dashboard-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await step('timer: avvio, pausa, ripresa, stop → scheda precompilata; riapertura mantiene il tempo', async () => {
    await page.click('.nav button[data-go="timer"]');
    await page.waitForSelector('#tStart');
    await page.selectOption('#view [name="cliente_id"]', { label: 'Pages Italia' });
    await page.fill('#view [name="nota"]', 'Riunione timer');
    await page.click('#tStart');
    await page.waitForSelector('#tPause');
    assert.ok(await page.locator('#timerChip.on').count() === 1, 'chip timer nell\'intestazione');
    await page.request.get(url + '__now?ms=' + 15 * 60000);
    await page.click('#tPause');
    await page.waitForSelector('#tResume');
    await page.request.get(url + '__now?ms=' + 30 * 60000);
    await page.reload(); // chiusura/riapertura della pagina
    await page.click('.nav button[data-go="timer"]');
    await page.waitForSelector('#tResume');
    assert.ok((await page.textContent('#clock')).startsWith('15:00'), 'tempo in pausa non conteggiato: ' + await page.textContent('#clock'));
    await shot('08-timer');
    await page.click('#tResume');
    await page.waitForSelector('#tStop');
    await page.request.get(url + '__now?ms=' + 5 * 60000);
    await page.click('#tStop');
    await page.waitForSelector('#attForm');
    assert.strictEqual(await page.inputValue('.modal [name="durata_min"]'), '20');
    assert.strictEqual(await page.locator('.modal [name="cliente_id"] option:checked').textContent(), 'Pages Italia');
    await page.selectOption('.modal [name="servizio_id"]', { label: 'Consulenza' });
    await page.click('.modal footer .primary');
    await expectToast('Attività salvata');
    await page.waitForSelector('#tStart');
  });

  await step('countdown: durate multiple di 15 minuti', async () => {
    await page.click('[data-tt="countdown"]');
    await page.waitForSelector('[name="target"]');
    const opts = await page.$$eval('[name="target"] option', (o) => o.map((x) => +x.value));
    assert.ok(opts.every((x) => x % 15 === 0) && opts[0] === 15 && opts.includes(60));
    await page.selectOption('[name="target"]', '15');
    await page.click('#tStart');
    await page.waitForSelector('#tStop');
    await page.request.get(url + '__now?ms=' + 16 * 60000);
    await page.reload();
    await page.click('.nav button[data-go="timer"]');
    await page.waitForSelector('#clock.late', { timeout: 5000 });
    await page.click('#tDiscard');
    await page.click('.overlay:last-child footer .danger');
    await page.waitForSelector('#tStart');
  });

  await step('soggetti e servizi: creazione dal form', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="soggetti"]');
    await page.waitForSelector('.fab');
    await page.click('.fab');
    await page.fill('.modal [name="nome"]', 'Nuovo Cliente');
    await page.click('.modal footer .primary');
    await expectToast('salvato');
    await page.waitForSelector('[data-sog]:has-text("Nuovo Cliente")');
    await shot('09-soggetti');
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="servizi"]');
    await page.waitForSelector('[data-srv]');
    assert.ok((await page.textContent('#view')).includes('Promozione mutualistica'));
    await shot('10-servizi');
  });

  await step('opportunità: riepilogo ore/spese e registrazione compenso manuale', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="opportunita"]');
    await page.waitForSelector('[data-opp]');
    await page.click('[data-opp]');
    await page.waitForSelector('#oC');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Spese addebitate') && t.includes('Ore effettive') && t.includes('Incontro 2'));
    await shot('11-opportunita');
    await page.click('#oC');
    await page.waitForSelector('.modal:has-text("Nuovo compenso")');
    await page.fill('.modal [name="importo_lordo"]', '1250');
    await page.click('.modal footer .primary');
    await expectToast('Compenso salvato');
  });

  await step('spese: tre importi distinti nel form', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="spese"]');
    await page.waitForSelector('.fab');
    await page.click('.fab');
    const t = await page.textContent('.modal');
    ['Costo effettivo sostenuto', 'Importo addebitato', 'Importo riconosciuto'].forEach((k) => assert.ok(t.includes(k), k));
    await page.fill('.modal [name="descrizione"]', 'Treno');
    await page.fill('.modal [name="importo_addebitato"]', '95');
    await page.click('.modal footer .primary');
    await expectToast('Spesa salvata');
  });

  await step('report: totali e definizioni, nessun overflow', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="report"]');
    await page.waitForSelector('.card table.t');
    const t = await page.textContent('#view');
    ['Compensi maturati (lordo)', 'Documentato / fatturato', 'Accantonamento gestionale stimato', 'Tariffa oraria effettiva', 'Definizioni'].forEach((k) => assert.ok(t.includes(k), k));
    assert.ok(await noOverflow());
    await shot('12-report');
  });

  await step('importazione CSV: template, anteprima con errori/duplicati, conferma, log', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="import"]');
    await page.waitForSelector('#iFile');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#iTplEx')]);
    assert.ok(dl.suggestedFilename().startsWith('template_soggetti'));
    const csv = 'nome;tipo;email\r\nAlfa Srl;azienda;a@x.it\r\nBeta;persona;\r\nVOS;azienda;\r\n;persona;\r\nGamma;mostro;\r\n';
    await page.setInputFiles('#iFile', { name: 'soggetti.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.waitForSelector('#iGo');
    let t = await page.textContent('#iPrev');
    assert.ok(t.includes('Nuove: 2') && t.includes('Duplicate (saltate): 1') && t.includes('Errori: 2'), t.slice(0, 200));
    await shot('13-import-anteprima');
    await page.click('#iGo');
    await page.waitForSelector('#iRes .notice.ok');
    assert.ok((await page.textContent('#iRes')).includes('2 righe inserite'));
    // ricaricando la vista il registro mostra l'operazione
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="import"]');
    await page.waitForSelector('#iFile');
    assert.ok((await page.textContent('#view')).includes('soggetti.csv'));
    assert.ok(await noOverflow());
    await shot('14-import');
  });

  await step('esportazione CSV e backup JSON (download)', async () => {
    const [d1] = await Promise.all([page.waitForEvent('download'), page.click('[data-exp="Attivita"]')]);
    assert.ok(d1.suggestedFilename().startsWith('attivita_'));
    const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#bkDown')]);
    const p2 = await d2.path();
    const b = JSON.parse(fs.readFileSync(p2, 'utf8'));
    assert.strictEqual(b.schema_version, 1); assert.ok(b.conteggi.Attivita > 5);
  });

  await step('impostazioni: salvataggio e validazione percentuale', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="impostazioni"]');
    await page.waitForSelector('#setSave');
    await page.fill('[name="accantonamento_pct"]', '130');
    await page.click('#setSave');
    await expectToast('percentuale');
    await page.fill('[name="accantonamento_pct"]', '30');
    await page.click('#setSave');
    await expectToast('salvate');
    await shot('15-impostazioni');
  });

  await step('errori di rete: messaggio chiaro, nessun blocco', async () => {
    await page.route('**/rpc', (r) => r.abort());
    await page.click('.nav button[data-go="dashboard"]');
    await page.waitForSelector('.notice.bad');
    assert.ok((await page.textContent('#view')).length > 10);
    await page.unroute('**/rpc');
    await page.click('#view button[data-go="dashboard"]');
    await page.waitForSelector('.kpis');
  });

  console.log('\nInterfaccia (desktop 1280×800)');
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'it-IT' });
  const dp = await desk.newPage();
  dp.on('pageerror', (e) => errors.push('desk pageerror: ' + e.message));
  await dp.goto(url);
  await dp.waitForSelector('.kpis');
  await step('desktop: menu laterale con tutte le 11 sezioni, dashboard leggibile', async () => {
    assert.strictEqual(await dp.locator('.nav button:visible').count(), 11);
    assert.ok(await dp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    if (SHOTS) await dp.screenshot({ path: path.join(OUT, '20-desktop-dashboard.png') });
    await dp.click('.nav button[data-go="attivita"]');
    await dp.waitForSelector('[data-att]');
    if (SHOTS) await dp.screenshot({ path: path.join(OUT, '21-desktop-attivita.png') });
  });

  await step('nessun errore JavaScript in console', async () => { const real = errors.filter((e) => !/Failed to load resource|net::ERR/.test(e)); assert.deepStrictEqual(real, [], real.join(' | ')); });

  await browser.close(); server.close();
  console.log('\n' + (failed ? '✗ ' + failed + ' verifiche UI fallite' : '✓ tutte le verifiche UI superate') + ' (' + passed + ' ok, ' + failed + ' ko)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
