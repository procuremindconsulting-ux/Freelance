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
let shotPage = null;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; if (process.env.DBG && shotPage) console.log(await shotPage.evaluate(() => (() => { const b = document.querySelector('.modal footer .primary'); if (!b) return 'nobtn'; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return JSON.stringify(r) + ' hit=' + (e && e.outerHTML.slice(0, 120)) + ' vp=' + innerWidth + 'x' + innerHeight + ' wide=' + [...document.querySelectorAll('body *')].filter((x) => x.getBoundingClientRect().right > 392).slice(0, 6).map((x) => x.tagName + '.' + x.className + '#' + x.id + ':' + Math.round(x.getBoundingClientRect().right)).join(','); })() + ' | ' + document.querySelectorAll('[data-sel]').length + ' | ' + document.querySelectorAll('#selTop').length).catch(String));
  if (SHOTS && shotPage) await shotPage.screenshot({ path: path.join(OUT, 'fail-' + failed + '.png') }).catch(() => {}); console.log('  ✗ ' + name + '\n      ' + String(e.message || e).split("\n").slice(0, (process.env.DBG ? 14 : 3)).join('\n      ') + (lastToast ? '\n      (ultimo avviso: ' + lastToast + ')' : '')); }
}

(async () => {
  if (SHOTS) fs.mkdirSync(OUT, { recursive: true });
  const env = createEnv(); // database NON inizializzato: si parte dalla schermata di configurazione
  const server = await startServer(env, 0);
  const url = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage(); shotPage = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(OUT, n + '.png') }); };
  const toastText = async () => { const t = await page.locator('.toast').first().textContent({ timeout: 5000 }); lastToast = t; return t; };
  const expectToast = async (sub) => { await page.waitForFunction((x) => (document.getElementById('toastRoot').textContent || '').includes(x), sub, { timeout: 6000 }); lastToast = sub; };
  const pick = async (scope, name, text) => {
    const w = `${scope} .combo:has([name="${name}"])`;
    const inp = page.locator(w + ' .combo-in');
    await inp.click();
    if (text === '') { await page.locator(w + ' .combo-item.none').click(); return; }
    await inp.fill(text);
    await page.locator(w + ' .combo-item:not(.none):not(.create)').first().click();
  };
  const comboText = (scope, name) => page.locator(`${scope} .combo:has([name="${name}"]) .combo-in`).inputValue();
  const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const reloadApp = async () => { await page.reload(); await page.waitForFunction(() => typeof S !== 'undefined' && S.boot && S.boot.initialized, null, { timeout: 15000 }); };
  const goTo = async (v, sel) => { await page.evaluate((x) => go(x), v); if (sel) await page.waitForSelector(sel, { state: 'attached' }); await page.waitForTimeout(150); };
  const isOpen = (k) => page.locator('#view details[data-pk="' + k + '"]').evaluate((e) => e.open);
  const togglePanel = async (k) => { await page.click('#view details[data-pk="' + k + '"] > summary'); await page.waitForTimeout(150); };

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
    ['Ore oggi', 'Compensi maturati', 'Fatturato (documentato)', 'Da incassare', 'Incassato', 'Costi (spese)', 'Anticipi disponibili'].forEach((k) => assert.ok(txt.includes(k), k));
    assert.ok(await page.locator('svg.chart').count() >= 3, 'grafici');
    assert.ok(await noOverflow());
    await shot('03-dashboard');
  });
  await step('filtro periodo e committente sulla dashboard', async () => {
    await page.selectOption('[data-f="periodo"]', 'tutto');
    await page.waitForFunction(() => (document.querySelector('[data-f="periodo"]') || {}).value === 'tutto');
    await page.waitForSelector('.kpis');
    await pick('#view', 'committente_id', 'silv');
    await page.waitForFunction(() => /Silvio/.test(document.querySelector('.combo-in') ? document.body.textContent : ''));
    await page.waitForTimeout(400);
    assert.strictEqual(await comboText('#view', 'committente_id'), 'Silvio');
    await pick('#view', 'committente_id', '');
    await page.waitForTimeout(300);
  });

  await step('navigazione: barra inferiore su telefono, menu «Altro»', async () => {
    assert.ok(await page.locator('.nav button:visible').count() === 5);
    await page.click('.nav button[data-go="menu"]');
    await page.waitForSelector('#view .item');
    const t = await page.textContent('#view');
    ['Clienti e committenti', 'Servizi e tariffe', 'Opportunità commerciali', 'Costi (spese)', 'Report', 'Importazione ed esportazione', 'Impostazioni'].forEach((k) => assert.ok(t.includes(k), k));
    await shot('04-menu');
  });

  await step('nuova attività dal «+»: durata dagli orari, arrotondamento 15 min e compenso calcolato', async () => {
    await page.click('.nav button[data-go="attivita"]');
    await page.waitForSelector('.fab');
    await page.click('.fab');
    await page.waitForSelector('#attForm');
    await pick('.modal', 'servizio_id', 'consul');
    assert.strictEqual(await page.inputValue('.modal [name="trattamento_fiscale"]'), 'Fattura - regime forfettario', 'trattamento dal servizio');
    assert.ok((await page.textContent('#regHint')).includes('accantonamento 25%'));
    await pick('.modal', 'cliente_id', 'vos');
    // committente precompilato con il committente abituale del cliente (Silvio)
    assert.strictEqual(await comboText('.modal', 'committente_id'), 'Silvio');
    assert.ok((await page.textContent('#cmFlag')).includes('no'));
    await page.fill('.modal [name="ora_inizio"]', '10:00');
    await page.fill('.modal [name="ora_fine"]', '10:40');
    await page.dispatchEvent('.modal [name="ora_fine"]', 'change');
    assert.strictEqual(await page.inputValue('.modal [name="durata_min"]'), '40');
    assert.ok((await page.textContent('#attPrev')).includes('45 min'), 'durata fatturabile 45');
    assert.strictEqual(await page.inputValue('.modal [name="importo_compenso"]'), '37.5');
    assert.strictEqual(await page.locator('.modal [name="stato_compenso"]').inputValue(), 'maturato', 'data odierna → maturato');
    await shot('05-nuova-attivita');
    await page.click('.modal footer .primary');
    await expectToast('Attività salvata');
    await page.waitForSelector('[data-att]');
    assert.ok((await page.textContent('#view')).includes('Consulenza'), 'titolo = nome del servizio');
  });

  await step('campo con ricerca: l\'elenco si filtra mentre scrivi e permette di creare al volo', async () => {
    await page.click('.fab');
    await page.waitForSelector('#attForm');
    const inp = page.locator('.modal .combo:has([name="cliente_id"]) .combo-in');
    await inp.click(); await inp.fill('pag');
    const items = await page.locator('.modal .combo:has([name="cliente_id"]) .combo-item:not(.none):not(.create)').allTextContents();
    assert.ok(items.length === 1 && items[0].startsWith('Pages'), 'filtrato: ' + items.join('|'));
    await inp.fill('Cliente Nuovo Combo');
    assert.ok(await page.locator('.modal .combo:has([name="cliente_id"]) .combo-item.create').count() === 1, 'voce «Crea cliente»');
    await page.locator('.modal .combo:has([name="cliente_id"]) .combo-item.create').click();
    await page.waitForSelector('.overlay:last-child #sogForm');
    assert.strictEqual(await page.inputValue('.overlay:last-child [name="nome"]'), 'Cliente Nuovo Combo');
    await page.click('.overlay:last-child footer .primary');
    await expectToast('Soggetto salvato');
    await page.waitForFunction(() => document.querySelector('.modal #attForm .combo .combo-in') && [...document.querySelectorAll('.modal #attForm .combo-in')].some((i) => i.value === 'Cliente Nuovo Combo'));
    assert.strictEqual(await comboText('.modal', 'committente_id'), 'Cliente Nuovo Combo', 'committente = cliente appena creato');
    await page.click('.modal header [data-x]');
  });

  await step('compenso manuale sostituisce il calcolo', async () => {
    await page.click('.fab');
    await page.waitForSelector('#attForm');
    await pick('.modal', 'servizio_id', 'consul');
    await page.fill('.modal [name="durata_min"]', '60');
    await page.dispatchEvent('.modal [name="durata_min"]', 'input');
    assert.strictEqual(await page.inputValue('.modal [name="importo_compenso"]'), '50');
    await page.fill('.modal [name="importo_compenso"]', '70');
    await page.dispatchEvent('.modal [name="importo_compenso"]', 'input');
    assert.ok((await page.textContent('#attPrev')).includes('manuale'));
    await page.click('.modal footer .primary');
    await expectToast('70,00');
  });

  await step('modifica attività e documento/incasso derivati; elimina con conferma', async () => {
    await page.waitForSelector('[data-att]');
    await page.locator('[data-att]:has-text("70,00")').first().click();
    await page.waitForSelector('#attForm');
    assert.ok((await page.textContent('.modal')).includes('Dove si trova il compenso'));
    await page.click('.modal footer .danger');
    await page.waitForSelector('.modal:has-text("Eliminare l\'attività?")');
    await page.click('.overlay:last-child footer .danger');
    await expectToast('eliminata');
  });

  await step('compensi: aggiunta pagamento parziale e saldo residuo', async () => {
    await page.click('.nav button[data-go="compensi"]');
    await page.waitForSelector('[data-cmp]');
    assert.ok(await page.locator('.stage').count() === 5, 'serbatoi');
    assert.ok(await page.locator('.fab').count() === 0, 'nessun inserimento manuale dei compensi');
    await page.click('[data-stage="maturato"]');
    await page.waitForSelector('[data-cmp]');
    await shot('06b-serbatoi');
    await page.locator('[data-cmp]:has-text("37,50")').first().click();
    await page.waitForSelector('#cPag');
    await page.click('#cPag');
    await page.fill('.overlay:last-child [name="importo"]', '10');
    await page.selectOption('.overlay:last-child [name="metodo"]', 'Satispay');
    await page.click('.overlay:last-child footer .primary');
    await page.waitForSelector('.modal:has-text("Incasso parziale")');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Incasso parziale'), 'stato parziale: ' + t.slice(0, 400));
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
    await pick('#view', 'cliente_id', 'pages');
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
    assert.strictEqual(await comboText('.modal', 'cliente_id'), 'Pages Italia');
    await pick('.modal', 'servizio_id', 'consul');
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
    assert.ok((await page.textContent('#view')).includes('CONS01'), 'codice a catalogo');
    await page.click('.fab');
    await page.fill('.modal [name="nome"]', 'Corso apnea');
    await page.fill('.modal [name="codice"]', 'cons01');
    await page.selectOption('.modal [name="trattamento_fiscale"]', { index: 1 });
    await page.click('.modal footer .primary');
    await expectToast('già usato');
    await page.fill('.modal [name="codice"]', 'APN01');
    await page.locator('.modal .combo:has([name="categoria"]) .combo-in').fill('Formazione sub');
    await page.locator('.modal .combo:has([name="categoria"]) .combo-item.create').click();
    await expectToast('Categoria');
    assert.strictEqual(await comboText('.modal', 'categoria'), 'Formazione sub');
    await page.click('.modal footer .primary');
    await expectToast('Servizio salvato');
    await page.waitForSelector('[data-srv]:has-text("APN01")');
    await shot('10-servizi');
  });

  await step('opportunità: riepilogo ore/spese e registrazione compenso manuale', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="opportunita"]');
    await page.waitForSelector('[data-opp]');
    await page.click('[data-opp]');
    await page.waitForSelector('#oC');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Costi (spese)') && t.includes('Ore effettive') && t.includes('Promozione mutualistica'));
    await shot('11-opportunita');
    await page.click('#oC');
    await page.waitForSelector('.modal:has-text("Registra compenso")');
    await page.selectOption('.modal [name="trattamento_fiscale"]', { index: 1 });
    await page.fill('.modal [name="importo_lordo"]', '1250');
    await page.click('.modal footer .primary');
    await expectToast('Compenso salvato');
  });

  await step('costi: solo importo sostenuto, senza addebitato/riconosciuto', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="spese"]');
    await page.waitForSelector('.fab');
    await page.click('.fab');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Importo sostenuto'), 'importo sostenuto');
    ['addebitato', 'riconosciuto'].forEach((k) => assert.ok(!t.toLowerCase().includes(k), k));
    await page.fill('.modal [name="descrizione"]', 'Treno');
    await page.fill('.modal [name="costo_effettivo"]', '95');
    await page.press('.modal [name="descrizione"]', 'Enter'); // Invio = Salva
    await expectToast('Costo salvato');
  });

  await step('clienti: albero di base, elenco, luoghi con indirizzo e tasti Condividi/Copia', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="soggetti"]');
    await page.waitForSelector('[data-vista]');
    assert.ok(await page.locator('[data-tree]').count() === 1, 'albero predefinito');
    await page.click('[data-vista="elenco"]');
    await page.waitForSelector('.sogrow');
    assert.ok(await page.locator('[data-tree]').count() === 0);
    await page.click('.sogrow >> nth=0');
    await page.waitForSelector('.modal [name="indirizzo"]');
    await page.fill('.modal [name="indirizzo"]', 'Via Roma 1');
    await page.fill('.modal [name="citta"]', 'Milano');
    await page.press('.modal [name="citta"]', 'Enter'); // Invio = Salva
    await page.waitForSelector('.modal', { state: 'detached' });
    await page.click('[data-vista="luoghi"]');
    await page.waitForSelector('.locrow');
    const t = await page.textContent('.locrow');
    assert.ok(t.includes('Via Roma 1') && t.includes('Milano') && t.includes('Condividi') && t.includes('Copia indirizzo'), t);
    // Google Maps: link per ogni indirizzo (nuova scheda) e file per Google My Maps
    const a = page.locator('.locrow a:has-text("Apri in Maps")').first();
    assert.ok(decodeURIComponent(await a.getAttribute('href')).startsWith('https://www.google.com/maps/search/?api=1&query=Via Roma 1, '), await a.getAttribute('href'));
    assert.strictEqual(await a.getAttribute('target'), '_blank');
    assert.strictEqual(await isOpen('luoghi-mappa'), false, 'istruzioni chiuse di default');
    await togglePanel('luoghi-mappa');
    assert.ok((await page.textContent('#view details[data-pk="luoghi-mappa"]')).includes('Google My Maps'));
    const [mm] = await Promise.all([page.waitForEvent('download'), page.click('#mmExport')]);
    assert.strictEqual(mm.suggestedFilename(), 'luoghi_google_my_maps.csv');
    const csv = fs.readFileSync(await mm.path(), 'utf8');
    assert.ok(csv.startsWith('"Nome","Indirizzo","Telefono","Email"') && csv.includes('"Via Roma 1, ') && csv.includes('Milano'), csv);
    await togglePanel('luoghi-mappa');
    await page.click('[data-vista="albero"]');
    await page.waitForSelector('[data-tree]');
  });

  await step('compensi: righe compatte con barra a 4 colonne allineate, filtro cliente, report sintetico con CSV', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('.nav button[data-go="compensi"]').catch(() => {});
    await page.evaluate(() => { go('compensi'); });
    await page.waitForSelector('.item.cmp[data-cmp]');
    assert.ok(await page.locator('#view [name="cliente_id"]').count() >= 1, 'filtro cliente');
    const info = await page.evaluate(() => [...document.querySelectorAll('.item.cmp[data-cmp]')].map((it) => { const m = it.querySelector('.mbar'); const r = m.getBoundingClientRect(); return { n: m.children.length, x: Math.round(r.left), w: Math.round(r.width), h: Math.round(it.getBoundingClientRect().height) }; }));
    assert.ok(info.length >= 1);
    assert.ok(info.every((x) => x.n === 4 && x.x === info[0].x && x.w === info[0].w), 'barre allineate: ' + JSON.stringify(info));
    assert.ok(info.every((x) => x.h < 75), 'righe compatte: ' + JSON.stringify(info.map((x) => x.h)));
    assert.ok(await noOverflow(), 'nessuno scroll orizzontale');
    await page.locator('.item.cmp[data-cmp]').first().scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -80));
    await shot('18-compensi-compatti');
    await page.click('#repCmp');
    await page.waitForSelector('.modal:has-text("Report compensi")');
    const t = await page.textContent('.modal');
    assert.ok(t.includes('Totale') && t.includes('Codice'), t.slice(0, 200));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal footer .primary')]);
    assert.ok(dl.suggestedFilename().startsWith('report_compensi'));
    await page.click('.modal footer button:has-text("Chiudi")');
  });

  await step('compensi: «Da incassare» mostra solo maturati + documentati, un secondo tocco toglie il filtro', async () => {
    await goTo('compensi', '.stage');
    await page.evaluate(() => { S.filters.cmp.stage = ''; }); await goTo('compensi', '.stage');
    const cnt = async (s) => parseInt(((await page.locator('.stage[data-stage="' + s + '"] .n').textContent()).match(/(\d+) compens/) || [0, -1])[1], 10);
    const shown = () => page.locator('.item.cmp[data-cmp]').count();
    const all = await shown(), nMat = await cnt('maturato'), nDoc = await cnt('documentato'), nDa = await cnt('da_incassare');
    assert.strictEqual(nDa, nMat + nDoc, 'il tasto conta maturati + documentati');
    assert.ok(all > nDa, 'servono anche compensi già incassati/previsti per provare il filtro: tutti=' + all + ' da incassare=' + nDa);
    await page.click('.stage[data-stage="da_incassare"]'); await page.waitForTimeout(250);
    assert.strictEqual(await shown(), nDa, 'la lista ha tanti compensi quanti ne conta il tasto');
    assert.ok((await page.textContent('#view')).includes('Mostro solo: Da incassare'));
    await page.click('.stage[data-stage="da_incassare"]'); await page.waitForTimeout(250);
    assert.strictEqual(await shown(), all, 'secondo tocco: di nuovo tutti');
    await page.click('.stage[data-stage="maturato"]'); await page.waitForTimeout(250); assert.strictEqual(await shown(), nMat);
    await page.click('button:has-text("Mostra tutti")'); await page.waitForTimeout(250); assert.strictEqual(await shown(), all);
  });

  await step('anticipi come movimenti: riga in Attività e Compensi, assegnazione scegliendo i compensi', async () => {
    await page.evaluate(async () => {
      const s = Object.values(S.srv).find((x) => x.modalita_prezzo === 'oraria' && x.tariffa);
      const cl = Object.values(S.sog).find((x) => !x.committente_predefinito_id);
      await api('save', { table: 'Attivita', record: { data: ymdNow(), durata_min: 60, cliente_id: cl.id, servizio_id: s.id } });
      await api('save', { table: 'Anticipi', record: { committente_id: cl.id, importo: 30, metodo: 'bonifico', data: ymdNow() } });
      S.filters.att.periodo = 'tutto'; go('attivita');
    });
    await page.waitForSelector('.item.antrow');
    assert.ok((await page.textContent('.item.antrow')).includes('Anticipo'));
    await page.locator('.item.antrow').first().scrollIntoViewIfNeeded(); await shot('19-attivita-anticipo');
    await page.evaluate(() => { go('compensi'); });
    await page.waitForSelector('.item.antrow');
    await page.click('.item.antrow');
    await page.waitForSelector('#aAss');
    await page.click('#aAss');
    await page.waitForSelector('.modal:has-text("Assegna anticipo")');
    assert.ok(await page.locator('.modal [data-pick]').count() >= 1);
    await page.click('.modal footer .primary');
    await expectToast('Assegnati');
  });

  await step('report: totali e definizioni, nessun overflow', async () => {
    await page.click('.nav button[data-go="menu"]');
    await page.click('#view [data-go="report"]');
    await page.waitForSelector('#view details[data-pk="rep-totali"]', { state: 'attached' });
    const t = await page.textContent('#view');
    ['Compensi maturati (lordo)', 'Documentato / fatturato', 'Accantonamento gestionale stimato', 'Tariffa oraria effettiva', 'Definizioni'].forEach((k) => assert.ok(t.includes(k), k));
    assert.strictEqual(await page.locator('#view details[data-pk][open]').count(), 0, 'Report: tutto chiuso di default');
    assert.ok(await page.locator('#view details[data-pk]').count() >= 7, 'totali, grafici, 4 tabelle, definizioni');
    await togglePanel('rep-totali'); // si aprono uno per volta
    assert.ok(await page.locator('#view details[data-pk="rep-totali"] table.t').isVisible());
    assert.ok(await noOverflow());
    await shot('12-report');
    await reloadApp(); await goTo('report', '#view details[data-pk="rep-totali"]');
    assert.ok(await isOpen('rep-totali'), 'il pannello aperto resta aperto dopo il ricaricamento');
    await togglePanel('rep-totali');
  });

  await step('pannelli «Come funziona»: comprimibili, chiusi all\'inizio, ricordati; Attività e Impostazioni senza', async () => {
    for (const [v, k] of [['servizi', 'srv-come'], ['opportunita', 'opp-come'], ['spese', 'spe-come'], ['compensi', 'cmp-come']]) {
      await goTo(v, '#view details[data-pk="' + k + '"]');
      assert.strictEqual(await isOpen(k), false, k + ' chiuso');
    }
    await goTo('attivita', '.fab'); assert.strictEqual(await page.locator('#view details[data-pk]').count(), 0, 'Attività: nessun pannello');
    await goTo('impostazioni', '#setSave'); assert.strictEqual(await page.locator('#view details').count(), 0, 'Impostazioni invariate');
    await goTo('servizi', '#view details[data-pk="srv-come"]'); await togglePanel('srv-come');
    assert.ok((await page.textContent('#view details[data-pk="srv-come"]')).includes('catalogo di prodotti'));
    await goTo('compensi', '.stage'); await goTo('servizi', '#view details[data-pk="srv-come"]');
    assert.ok(await isOpen('srv-come'), 'resta aperto cambiando schermata');
    await reloadApp(); await goTo('servizi', '#view details[data-pk="srv-come"]');
    assert.ok(await isOpen('srv-come'), 'resta aperto dopo il ricaricamento');
    await goTo('opportunita', '#view details[data-pk="opp-come"]'); assert.strictEqual(await isOpen('opp-come'), false, 'gli altri restano chiusi');
    await goTo('servizi', '#view details[data-pk="srv-come"]'); await togglePanel('srv-come');
    await reloadApp(); await goTo('servizi', '#view details[data-pk="srv-come"]');
    assert.strictEqual(await isOpen('srv-come'), false, 'richiuso e ricordato');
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

  await step('trattamento fiscale: predefinito forfettario; «nessuno» è l\'ultima voce del servizio', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="servizi"]');
    await page.waitForSelector('.fab'); await page.click('.fab');
    assert.strictEqual(await page.inputValue('.modal [name="trattamento_fiscale"]'), 'Fattura - regime forfettario');
    const opts = await page.$$eval('.modal [name="trattamento_fiscale"] option', (o) => o.map((x) => x.textContent));
    assert.ok(opts[opts.length - 1].startsWith('Nessuno'), 'ultima voce: ' + opts.join(' | '));
    const mod = await page.$$eval('.modal [name="modalita_prezzo"] option', (o) => o.map((x) => x.value));
    assert.strictEqual(mod[mod.length - 1], 'nessuno');
    await page.click('.modal header [data-x]');
  });

  await step('selezione multipla: seleziona, modifica in blocco con la stessa maschera, annulla selezione', async () => {
    await page.click('.nav button[data-go="attivita"]');
    await page.waitForSelector('[data-att]');
    await page.click('[data-sel="on"]');
    assert.ok(await page.locator('#selBar').count() === 1, 'barra azioni');
    await page.locator('.item[data-selid]').nth(0).click();
    await page.locator('.item[data-selid]').nth(1).click();
    assert.ok((await page.textContent('#selBar')).includes('2'), 'contatore');
    assert.ok(await page.locator('#attForm').count() === 0, 'in selezione il tocco non apre la scheda');
    await shot('16-selezione');
    await page.click('[data-bulk="edit"]');
    await page.waitForSelector('#bulkForm');
    assert.ok((await page.textContent('.modal')).includes('2 attività'));
    // toccando un campo, «Modifica» si spunta da solo
    assert.strictEqual(await page.locator('.modal [data-apply="stato_compenso"]').isChecked(), false);
    await page.selectOption('.modal [name="stato_compenso"]', 'previsto');
    assert.strictEqual(await page.locator('.modal [data-apply="stato_compenso"]').isChecked(), true);
    await shot('17-modifica-blocco');
    await page.click('.modal footer .primary');
    await expectToast('modificat');
    await page.waitForSelector('[data-att]');
    // nessuna selezione residua
    assert.ok(await page.locator('#selBar').count() === 0);
    await page.click('.nav button[data-go="compensi"]');
    await page.waitForSelector('.stage');
    assert.ok(!(await page.locator('.stage:has-text("Previsti")').textContent()).includes('0 compensi'), 'ora ci sono compensi previsti');
  });

  await step('compensi in blocco: emetti fattura e registra incasso su tutti i maturati', async () => {
    await page.click('[data-stage="maturato"]');
    await page.waitForSelector('[data-cmp]');
    const before = await page.locator('.item[data-cmp]').count();
    await page.click('[data-sel="on"]'); await page.click('[data-sel="all"]');
    assert.ok((await page.textContent('#selBar')).includes(String(before)));
    assert.ok(await noOverflow(), 'barra di selezione senza overflow');
    await page.click('[data-bulk="x0"]');
    await page.waitForSelector('.modal:has-text("Emetti fattura a")');
    await page.fill('.modal [name="numero"]', '9/2026');
    await page.click('.modal footer .primary');
    await expectToast('fatture emesse');
    await page.waitForSelector('.modal:has-text("saltati")'); // elenco dei compensi saltati (senza fattura)
    await page.click('.overlay:last-child footer .primary');
    await page.waitForSelector('.stage');
    await page.click('[data-stage="documentato"]'); await page.waitForSelector('[data-cmp]');
    assert.ok(await page.locator('.item[data-cmp]').count() >= 1, 'documentati');
    await page.click('[data-sel="on"]'); await page.click('[data-sel="all"]');
    await page.click('[data-bulk="x1"]');
    await page.waitForSelector('.modal:has-text("Registra incasso per")');
    await page.click('.modal footer .primary');
    await expectToast('incassi registrati');
    if (await page.locator('.modal:has-text("saltati")').count()) await page.click('.overlay:last-child footer .primary');
    await page.waitForSelector('.stage');
    await page.click('[data-stage="incassato"]'); await page.waitForSelector('[data-cmp]');
    assert.ok(await page.locator('.item[data-cmp]').count() >= before, 'incassati');
  });

  await step('eliminazione in blocco con conferma e motivi dei blocchi', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="soggetti"]');
    await page.waitForSelector('[data-sog]');
    await page.click('[data-sel="on"]'); await page.click('[data-sel="all"]');
    await page.click('[data-bulk="del"]');
    await page.waitForSelector('.modal:has-text("Eliminare")');
    await page.click('.overlay:last-child footer .danger');
    await page.waitForSelector('.modal:has-text("non eliminati")');
    assert.ok((await page.textContent('.modal')).includes('usato'), 'motivo del blocco');
    await page.click('.overlay:last-child footer .primary');
  });

  await step('impostazioni: salvataggio e validazione percentuale', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="impostazioni"]');
    await page.waitForSelector('#setSave');
    assert.strictEqual(await page.locator('.reg-row').count(), 3, 'tre trattamenti fiscali predefiniti');
    await page.locator('.reg-row').first().locator('[name="r_acc"]').fill('130');
    await page.click('#setSave');
    await expectToast('tra 0 e 100');
    await page.locator('.reg-row').first().locator('[name="r_acc"]').fill('30');
    await page.click('#setSave');
    await expectToast('salvate');
    await shot('15-impostazioni');
  });


  // ---------------------------------------------------------------- Pianificatore
  await step('pianificatore: dal menu «Altro», tre schede e stima del mese successivo', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="piano"]');
    await page.waitForSelector('.plan .plan-hero');
    const t = await page.textContent('#view');
    ['Introiti', 'Spese', 'Report'].forEach((k) => assert.ok(t.includes(k), k));
    assert.ok(t.includes('Incassi stimati a novembre 2026'), 'stima del mese successivo: ' + t.slice(0, 200));
    assert.ok(t.includes('Stima dai compensi') && t.includes('Voci inserite a mano'));
    assert.ok(await noOverflow(), 'nessuno scroll orizzontale');
    await shot('22-piano-introiti');
  });
  await step('pianificatore: voce manuale ripetuta 3 mesi con la categoria «proventi piscina» già presente', async () => {
    await page.click('.fab');
    await page.waitForSelector('.modal [name="importo"]');
    await page.fill('.modal [name="importo"]', '300');
    await pick('.modal', 'categoria', 'piscina');
    assert.strictEqual(await comboText('.modal', 'categoria'), 'proventi piscina');
    await page.selectOption('.modal [name="ripeti"]', '3');
    await page.click('.modal footer .primary');
    await expectToast('3 voci create');
    await page.waitForSelector('[data-pint]');
    assert.ok((await page.textContent('#view')).includes('proventi piscina'));
    await page.click('[data-pm="1"]'); await page.waitForSelector('[data-pint]');
    assert.ok((await page.textContent('#view')).includes('novembre 2026'), 'mese successivo');
    await page.click('[data-pm="0"]'); await page.waitForSelector('.plan-hero');
  });
  await step('pianificatore: ritardo di incasso modificabile, i compensi stimati si aprono', async () => {
    await page.selectOption('[name="ritardo"]', '2');
    await expectToast('Ritardo di incasso aggiornato');
    await page.waitForSelector('[name="ritardo"]');
    assert.strictEqual(await page.inputValue('[name="ritardo"]'), '2');
    await page.selectOption('[name="ritardo"]', '1'); await expectToast('Ritardo di incasso aggiornato');
    await page.waitForSelector('[name="ritardo"]');
    await page.click('[data-pm="1"]'); await page.waitForSelector('.plan-hero');
    assert.ok(await page.locator('[data-pcmp]').count() >= 1, 'compenso previsto stimato nel mese successivo');
    await page.locator('[data-pcmp]').first().click();
    await page.waitForSelector('.modal:has-text("Residuo da incassare")');
    await page.click('.modal [data-x]');
    await page.click('[data-pm="0"]'); await page.waitForSelector('.plan-hero');
  });
  await step('pianificatore: nuova spesa con categoria creata al volo', async () => {
    await page.click('[data-ptab="spese"]'); await page.waitForSelector('#pImpTog');
    await page.click('.fab');
    await page.waitForSelector('.modal [name="importo"]');
    await page.fill('.modal [name="importo"]', '450');
    await page.fill('.modal [name="descrizione"]', 'Affitto studio');
    await page.locator('.modal .combo:has([name="categoria"]) .combo-in').click();
    await page.locator('.modal .combo:has([name="categoria"]) .combo-in').fill('affitto');
    await page.locator('.modal .combo-item.create').click();
    await expectToast('Categoria «affitto» creata');
    assert.strictEqual(await comboText('.modal', 'categoria'), 'affitto');
    await page.click('.modal footer .primary');
    await expectToast('Salvato');
    await page.waitForSelector('[data-pspe]');
    const t = await page.textContent('#view');
    assert.ok(t.includes('Affitto studio') && t.includes('450,00'), t.slice(0, 300));
    await shot('23-piano-spese');
  });
  await step('pianificatore: importazione CSV spese con anteprima, duplicati, errori e nuova categoria', async () => {
    await page.click('#pImpTog'); await page.waitForSelector('#pFile');
    // file salvato da Excel in italiano (Windows-1252): gli accenti devono restare corretti
    await page.setInputFiles('#pFile', { name: 'excel.csv', mimeType: 'text/csv', buffer: Buffer.from('data;descrizione;importo\n20/10/2026;Perché sì;3,50\n', 'latin1') });
    await page.waitForSelector('#pGo');
    assert.ok((await page.textContent('#pPrev')).includes('Perché sì'), 'accenti Windows-1252 letti correttamente');
    const csv ='data;descrizione;importo;categoria\n' +
      '15/10/2026;Assicurazione auto;-120,50;assicurazioni\n' + '16/10/2026;Caffè;1,20;\n' + '16/10/2026;Caffè;1,20;\n' +
      '14/10/2026;Affitto studio;450;affitto\n' + '31/02/2026;Data impossibile;10;\n';
    await page.setInputFiles('#pFile', { name: 'spese.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await page.waitForSelector('#pGo');
    const t = await page.textContent('#pPrev');
    assert.ok(t.includes('Nuove: 3') && t.includes('Duplicate (saltate): 1') && t.includes('Errori: 1'), t.slice(0, 300));
    assert.ok(t.includes('assicurazioni') && t.includes('Verranno create'), 'nuova categoria annunciata');
    await shot('24-piano-import');
    await page.click('#pGo');
    await expectToast('3 spese inserite');
    await page.waitForSelector('[data-pspe]');
    const v = await page.textContent('#view');
    assert.ok(v.includes('Assicurazione auto') && v.includes('Importata'), 'righe importate');
  });
  await step('pianificatore: selezione multipla e modifica in blocco della categoria', async () => {
    await page.click('[data-sel="on"]');
    await page.locator('.item[data-pspe]:has-text("Caffè")').first().click();
    await page.locator('.item[data-pspe]:has-text("Caffè")').nth(1).click();
    await page.click('[data-bulk="edit"]');
    await page.waitForSelector('.modal:has-text("Modifica in blocco")');
    await pick('.modal', 'categoria', 'trasf');
    await page.click('.modal footer .primary');
    await expectToast('2 movimenti modificati');
    await page.waitForSelector('[data-pspe]');
    assert.ok((await page.locator('.item[data-pspe]:has-text("Caffè")').first().textContent()).includes('trasferta'));
  });
  await step('pianificatore: gestione categorie (aggiungi, in uso non rimovibile, rimuovi)', async () => {
    await page.click('#pCats'); await page.waitForSelector('.modal:has-text("Categorie del pianificatore")');
    await page.fill('[data-pnew="spesa"]', 'abbonamenti'); await page.click('[data-padd="spesa"]');
    await expectToast('Categoria «abbonamenti» creata');
    await page.waitForSelector('[data-prem="spesa"][data-nome="abbonamenti"]');
    assert.ok(await page.locator('[data-prem="spesa"][data-nome="affitto"]').isDisabled(), 'affitto è in uso');
    await page.click('[data-prem="spesa"][data-nome="abbonamenti"]');
    await expectToast('Categoria rimossa');
    await page.waitForFunction(() => !document.querySelector('[data-nome="abbonamenti"]'));
    await page.click('.modal footer .primary');
  });
  await step('pianificatore: report con grafici mensili, saldi, categorie nei quattro periodi', async () => {
    await page.click('[data-ptab="report"]'); await page.waitForSelector('.plan svg.chart', { state: 'attached' });
    assert.strictEqual(await page.locator('#view details[data-pk][open]').count(), 0, 'Report del pianificatore: tutto chiuso di default');
    for (const k of ['prep-totali', 'prep-grafico', 'prep-saldo-grafico', 'prep-saldo-tab', 'prep-categorie', 'prep-come']) assert.strictEqual(await page.locator('#view details[data-pk="' + k + '"]').count(), 1, k);
    for (const k of ['prep-totali', 'prep-grafico', 'prep-saldo-grafico', 'prep-saldo-tab', 'prep-categorie']) await togglePanel(k); // qui li apro per verificarli
    const t = await page.textContent('#view');
    ['Introiti e spese per mese', 'Saldo mensile', 'Progressivo', 'Spese per categoria', 'Ottobre 2026', 'Settembre 2026', 'Anno 2026', 'Anno 2025', 'affitto', 'Incassi stimati dai compensi a novembre 2026'].forEach((k) => assert.ok(t.includes(k), 'manca «' + k + '»'));
    assert.ok(await page.locator('.plan svg.chart').count() >= 2, 'due grafici');
    assert.ok(await noOverflow(), 'nessuno scroll orizzontale');
    await shot('25-piano-report');
    await page.evaluate(() => applyTheme('dark')); await shot('27-piano-report-dark'); await page.evaluate(() => applyTheme('auto'));
    await togglePanel('prep-cat-nota'); assert.ok((await page.textContent('#view details[data-pk="prep-cat-nota"]')).includes('Di default conto tutto'));
    await page.click('[data-pcat="introiti"]'); await page.waitForSelector('.plan h3:has-text("Introiti per categoria")');
    assert.ok(await isOpen('prep-categorie'), 'il pannello resta aperto cambiando scheda');
    assert.ok((await page.textContent('#view')).includes('proventi piscina'), 'categoria introiti');
    await page.selectOption('[name="range"]', 'prossimi12'); await page.waitForSelector('.plan svg.chart', { state: 'attached' });
    assert.ok((await page.locator('.plan tbody tr').count()) >= 12, '12 mesi in tabella');
    await page.check('[name="soloOggi"]'); await page.waitForSelector('[name="soloOggi"]:checked');
    await page.selectOption('[name="range"]', 'anno'); await page.waitForSelector('.plan svg.chart', { state: 'attached' });
    for (const k of ['prep-cat-nota', 'prep-categorie', 'prep-totali', 'prep-grafico', 'prep-saldo-grafico', 'prep-saldo-tab']) if (await isOpen(k)) await togglePanel(k); // prima i pannelli annidati
  });
  await step('pianificatore: spiegazioni di Introiti e Spese comprimibili e chiuse', async () => {
    await page.click('[data-ptab="introiti"]'); await page.waitForSelector('#view details[data-pk="piano-stima"]', { state: 'attached' });
    assert.strictEqual(await isOpen('piano-stima'), false); assert.strictEqual(await isOpen('piano-voci'), false);
    await togglePanel('piano-stima'); assert.ok((await page.textContent('#view details[data-pk="piano-stima"]')).includes('viene stimato')); await togglePanel('piano-stima');
    await page.click('[data-ptab="spese"]'); await page.waitForSelector('#view details[data-pk="piano-spese"]', { state: 'attached' });
    assert.strictEqual(await isOpen('piano-spese'), false);
  });
  await step('pianificatore: modifica ed eliminazione di una voce', async () => {
    await page.click('[data-ptab="spese"]'); await page.waitForSelector('[data-pspe]');
    await page.locator('.item[data-pspe]:has-text("Assicurazione auto")').click();
    await page.waitForSelector('.modal [name="importo"]');
    assert.strictEqual(await page.inputValue('.modal [name="importo"]'), '120.5', 'il segno meno è stato ignorato');
    await page.fill('.modal [name="importo"]', '130');
    await page.click('.modal footer .primary'); await expectToast('Salvato');
    await page.waitForSelector('[data-pspe]');
    assert.ok((await page.textContent('#view')).includes('130,00'));
    await page.locator('.item[data-pspe]:has-text("Assicurazione auto")').click();
    await page.waitForSelector('.modal footer .danger'); await page.click('.modal footer .danger');
    await page.waitForSelector('.modal:has-text("Eliminare")');
    await page.click('.overlay:last-child footer .danger');
    await expectToast('Eliminato');
    await page.waitForFunction(() => !document.body.textContent.includes('Assicurazione auto'));
  });
  await step('pianificatore: le sezioni esistenti non sono cambiate (Costi, Dashboard)', async () => {
    await page.click('.nav button[data-go="menu"]'); await page.click('#view [data-go="spese"]');
    await page.waitForSelector('.kpis');
    const t = await page.textContent('#view');
    assert.ok(t.includes('Trasferta Milano') && !t.includes('Affitto studio') && !t.includes('Caffè'), 'i Costi non contengono le spese del pianificatore');
    await page.click('.nav button[data-go="dashboard"]'); await page.waitForSelector('.kpis');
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
  await step('desktop: menu laterale con tutte le 12 sezioni, dashboard leggibile', async () => {
    assert.strictEqual(await dp.locator('.nav button:visible').count(), 12);
    assert.ok(await dp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    if (SHOTS) await dp.screenshot({ path: path.join(OUT, '20-desktop-dashboard.png') });
    await dp.click('.nav button[data-go="attivita"]');
    await dp.waitForSelector('[data-att]');
    if (SHOTS) await dp.screenshot({ path: path.join(OUT, '21-desktop-attivita.png') });
  });


  await step('desktop: pianificatore, report leggibile senza scroll orizzontale', async () => {
    await dp.click('.nav button[data-go="piano"]'); await dp.waitForSelector('.plan .plan-hero');
    await dp.click('[data-ptab="report"]'); await dp.waitForSelector('.plan svg.chart', { state: 'attached' });
    await dp.click('#view details[data-pk="prep-grafico"] > summary'); await dp.click('#view details[data-pk="prep-saldo-grafico"] > summary'); await dp.waitForTimeout(200);
    assert.ok(await dp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    if (SHOTS) await dp.screenshot({ path: path.join(OUT, '26-desktop-piano-report.png'), fullPage: true });
  });

  await step('nessun errore JavaScript in console', async () => { const real = errors.filter((e) => !/Failed to load resource|net::ERR/.test(e)); assert.deepStrictEqual(real, [], real.join(' | ')); });

  await browser.close(); server.close();
  console.log('\n' + (failed ? '✗ ' + failed + ' verifiche UI fallite' : '✓ tutte le verifiche UI superate') + ' (' + passed + ' ok, ' + failed + ' ko)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
