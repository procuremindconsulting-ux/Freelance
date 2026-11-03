/**
 * Suite di test del backend (src/*.gs) eseguita in Node sul simulatore in memoria.
 * Uso: node test/run.js
 * NB: verifica la logica applicativa; NON sostituisce la prova su Google (vedi TESTS.md).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createEnv } = require('../dev/gas-sim.js');

let passed = 0, failed = 0;
const FORF = 'Fattura - regime forfettario', RIT = 'Fattura con ritenuta d\'acconto', NOFAT = 'Nessuna fattura';
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; failures.push([name, e]); console.log('  ✗ ' + name + '\n      ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n      ')); }
}
function section(t) { console.log('\n' + t); }
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.005, (m || '') + ' atteso ' + b + ' ottenuto ' + a);

function fresh() { const e = createEnv(); e.ok('setup'); return e; }
const mk = {
  sog(e, nome, extra) { return e.ok('save', { table: 'Soggetti', record: Object.assign({ nome }, extra || {}) }); },
  srv(e, nome, modalita, tariffa, extra) { return e.ok('save', { table: 'Servizi', record: Object.assign({ nome, modalita_prezzo: modalita, tariffa, trattamento_fiscale: modalita === 'nessuno' ? '' : FORF }, extra || {}) }); },
  att(e, rec, extra) { return e.ok('save', { table: 'Attivita', record: rec, ...(extra || {}) }); }
};
const saveAtt = (e, rec) => e.ok('save', { table: 'Attivita', record: rec });
const lastErr = (e, method, payload) => { const r = e.call(method, payload); assert.strictEqual(r.ok, false, 'doveva fallire'); return r.error; };

// ------------------------------------------------------------------------------------
section('Core: funzioni pure');
{
  const e = createEnv();
  const R = (c) => e.run(c);
  test('arrotondamento al quarto d\'ora (ceil, 0 → 0)', () => {
    const cases = [[0, 0], [1, 15], [15, 15], [16, 30], [30, 30], [31, 45], [45, 45], [46, 60], [60, 60], [61, 75], [100, 105]];
    cases.forEach(([m, x]) => assert.strictEqual(R(`roundBillable_(${m},15)`), x, m + ' min'));
    assert.strictEqual(R('roundBillable_(37,0)'), 37, 'step 0 = nessun arrotondamento');
  });
  test('durata da orari, anche oltre mezzanotte', () => {
    assert.strictEqual(R(`minutesBetween_('09:00','10:20')`), 80);
    assert.strictEqual(R(`minutesBetween_('23:30','00:15')`), 45);
  });
  test('numeri in formato italiano e inglese', () => {
    const f = (s) => R(`toNumber_(${JSON.stringify(s)})`);
    assert.strictEqual(f('1.234,56'), 1234.56); assert.strictEqual(f('12,5'), 12.5); assert.strictEqual(f('12.5'), 12.5);
    assert.strictEqual(f('1,234.56'), 1234.56); assert.strictEqual(f('€ 95'), 95); assert.ok(Number.isNaN(f('abc'))); assert.strictEqual(f(''), null);
  });
  test('date: gg/mm/aaaa, ISO, date inesistenti respinte', () => {
    assert.strictEqual(R(`normDate_('05/03/2026')`), '2026-03-05'); assert.strictEqual(R(`normDate_('2026-3-5')`), '2026-03-05');
    assert.strictEqual(R(`normDate_('31/02/2026')`), null); assert.strictEqual(R(`normDate_('')`), '');
  });
  test('compenso: oraria su minuti fatturabili, giornaliera/fisso senza conversione oraria', () => {
    near(R(`computeCompenso_({modalita:'oraria',tariffa:50,durata_min:40,durata_fatt_min:45})`), 37.5);
    assert.strictEqual(R(`computeCompenso_({modalita:'giornaliera',tariffa:200,durata_min:60,quantita:''})`), 200);
    assert.strictEqual(R(`computeCompenso_({modalita:'giornaliera',tariffa:200,quantita:0.5})`), 100);
    assert.strictEqual(R(`computeCompenso_({modalita:'fisso',tariffa:95,durata_min:600})`), 95);
    assert.strictEqual(R(`computeCompenso_({modalita:'nessuno',tariffa:50,durata_min:60})`), null);
    assert.strictEqual(R(`computeCompenso_({modalita:'oraria',tariffa:'',durata_min:60})`), null);
  });
  test('CSV: virgolette, separatori, BOM, anti formula-injection in export', () => {
    const p = JSON.parse(JSON.stringify(R(`parseCsv_('\\uFEFFa;b;c\\r\\n"x;1";"y ""q""";3\\r\\n')`)));
    assert.deepStrictEqual(p.headers, ['a', 'b', 'c']); assert.deepStrictEqual(p.rows[0], ['x;1', 'y "q"', '3']);
    assert.strictEqual(R(`parseCsv_('a,b\\n1,2').delimiter`), ',');
    assert.ok(R(`toCsv_(['a'],[['=1+1']])`).includes("'=1+1"));
  });
}

// ------------------------------------------------------------------------------------
section('Inizializzazione database');
{
  const e = createEnv();
  test('prima dell\'inizializzazione l\'app lo segnala', () => {
    const b = e.ok('bootstrap'); assert.strictEqual(b.initialized, false); assert.ok(b.problems.length > 0);
  });
  test('creazione da zero: fogli, intestazioni, impostazioni predefinite', () => {
    const r = e.ok('setup');
    assert.strictEqual(r.ok, true);
    const names = e.spreadsheet().sheets.map(s => s.name);
    ['Impostazioni', 'Soggetti', 'Servizi', 'Attivita', 'Opportunita', 'Compensi', 'Documenti', 'Pagamenti', 'Spese', 'Timer', 'ImportLog'].forEach(n => assert.ok(names.includes(n), 'manca ' + n));
    assert.ok(!names.includes('Foglio1'), 'Foglio1 vuoto rimosso');
    const set = e.run('readSettings_()');
    assert.strictEqual(set.accantonamento_pct, '25'); assert.strictEqual(set.ritenuta_pct, '20'); assert.strictEqual(set.arrotondamento_default_min, '15');
    assert.ok(set.metodi_pagamento.includes('Satispay'));
  });
  test('idempotente: secondo lancio non duplica fogli né righe', () => {
    const before = e.spreadsheet().sheets.map(s => s.name + s.getLastRow() + 'x' + s.getLastColumn()).join();
    const r = e.ok('setup');
    const after = e.spreadsheet().sheets.map(s => s.name + s.getLastRow() + 'x' + s.getLastColumn()).join();
    assert.strictEqual(after, before); assert.ok(r.log[0].includes('già a posto'));
  });
  test('una colonna mancante viene accodata senza toccare i dati', () => {
    mk.sog(e, 'Test Colonne');
    const sh = e.spreadsheet().getSheetByName('Soggetti');
    const hd = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const i = hd.indexOf('telefono') + 1;
    sh.grid.forEach(r => r.splice(i - 1, 1)); // simula foglio con colonna mancante
    assert.ok(e.ok('bootstrap').initialized === false);
    e.ok('setup');
    assert.ok(e.ok('bootstrap').initialized);
    assert.strictEqual(e.ok('list', { table: 'Soggetti' }).rows[0].nome, 'Test Colonne');
  });
  test('schema che cresce oltre le 26 colonne di un foglio nuovo: colonne allargate, dati intatti', () => {
    const f = fresh(); mk.sog(f, 'Prima');
    f.run(`TABLES.Attivita.cols.push(C_('campo_futuro', 'text')); TABLES.Soggetti.cols.push(C_('extra', 'text'));`);
    const r = f.ok('setup');
    assert.ok(r.log.some((x) => x.includes('campo_futuro')) && r.ok);
    const sh = f.spreadsheet().getSheetByName('Attivita');
    assert.strictEqual(sh.getRange(1, sh.getLastColumn()).getValue(), 'campo_futuro'); assert.ok(sh.getLastColumn() > 26);
    assert.strictEqual(f.ok('list', { table: 'Soggetti' }).rows[0].nome, 'Prima');
  });
  test('database vuoto: dashboard e report a zero senza errori', () => {
    const f = fresh();
    const d = f.ok('dashboard', { filters: { periodo: 'mese' } });
    assert.strictEqual(d.report.totali.compenso, 0); assert.strictEqual(d.ore.oggi, 0); assert.strictEqual(d.recenti.length, 0);
    assert.strictEqual(d.report.totali.tariffa_eff, null); assert.strictEqual(d.timer.attivo, null);
    const r = f.ok('report', { filters: { periodo: 'tutto' } });
    assert.strictEqual(r.totali.incassato, 0); assert.deepStrictEqual(r.per_cliente, []);
  });
}

// ------------------------------------------------------------------------------------
section('Attività: creazione, modifica, tariffe, committente');
{
  const e = fresh();
  const vos = mk.sog(e, 'VOS'), silvio = mk.sog(e, 'Silvio');
  const oraria = mk.srv(e, 'Consulenza', 'oraria', 50);
  const giorn = mk.srv(e, 'Giornata cliente', 'giornaliera', 200, { arrotondamento_min: 0 });
  const fisso = mk.srv(e, 'Uscita acque libere', 'fisso', 95);
  let a1;
  test('servizio orario: default arrotondamento 15 minuti, durata giornata 480', () => {
    assert.strictEqual(oraria.arrotondamento_min, 15); assert.strictEqual(oraria.durata_giornata_min, 480);
    assert.strictEqual(giorn.arrotondamento_min, 0);
  });
  test('crea attività 40 min a 50 €/h → fatturabile 45 min, 37,50 €', () => {
    a1 = saveAtt(e, { data: '2026-10-13', ora_inizio: '09:00', ora_fine: '09:40', cliente_id: vos.id, committente_id: silvio.id, servizio_id: oraria.id, descrizione: 'Call' });
    assert.strictEqual(a1.durata_min, 40); assert.strictEqual(a1.durata_fatt_min, 45);
    near(a1.importo_compenso, 37.5); assert.strictEqual(a1.compenso_tipo, 'calcolato');
    assert.strictEqual(a1.tariffa_snap, 50); assert.strictEqual(a1.arrotondamento_snap, 15);
  });
  test('la durata effettiva resta al minuto (non alterata dall\'arrotondamento)', () => {
    const got = e.ok('get', { table: 'Attivita', id: a1.id }).record; assert.strictEqual(got.durata_min, 40);
  });
  test('committente diverso dal cliente: flag «uguale» = no, compenso intestato a Silvio', () => {
    assert.strictEqual(a1.committente_uguale, 'no'); assert.strictEqual(a1.committente_id, silvio.id);
    const comp = e.ok('list', { table: 'Compensi' }).rows[0]; assert.strictEqual(comp.committente_id, silvio.id); assert.strictEqual(comp.attivita_id, a1.id);
  });
  test('committente vuoto → precompilato uguale al cliente; poi committente predefinito del cliente', () => {
    const a = saveAtt(e, { data: '2026-10-13', durata_min: 30, cliente_id: vos.id, servizio_id: oraria.id });
    assert.strictEqual(a.committente_id, vos.id); assert.strictEqual(a.committente_uguale, 'si');
    e.ok('save', { table: 'Soggetti', record: Object.assign({}, vos, { committente_predefinito_id: silvio.id }) });
    const b = saveAtt(e, { data: '2026-10-13', durata_min: 30, cliente_id: vos.id, servizio_id: oraria.id });
    assert.strictEqual(b.committente_id, silvio.id); assert.strictEqual(b.committente_uguale, 'no');
  });
  test('tariffa giornaliera a forfait: nessuna conversione in oraria, nessun arrotondamento', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 95, cliente_id: vos.id, servizio_id: giorn.id });
    assert.strictEqual(a.importo_compenso, 200); assert.strictEqual(a.durata_fatt_min, '');
    const b = saveAtt(e, { data: '2026-10-12', durata_min: 95, cliente_id: vos.id, servizio_id: giorn.id, quantita: 2 });
    assert.strictEqual(b.importo_compenso, 400);
  });
  test('importo fisso per attività', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 240, cliente_id: vos.id, servizio_id: fisso.id });
    assert.strictEqual(a.importo_compenso, 95);
  });
  test('importo manuale sostituisce il calcolo e resta manuale alla modifica', () => {
    const a = e.ok('save', { table: 'Attivita', record: { data: '2026-10-11', durata_min: 60, servizio_id: oraria.id, importo_compenso: '70,5' , importo_manuale: true } });
    assert.strictEqual(a.importo_compenso, 70.5); assert.strictEqual(a.compenso_tipo, 'manuale');
    const b = e.ok('save', { table: 'Attivita', record: { id: a.id, aggiornato_il: a.aggiornato_il, durata_min: 90 } });
    assert.strictEqual(b.importo_compenso, 70.5); assert.strictEqual(b.compenso_tipo, 'manuale');
  });
  test('modifica: durata aggiornata ricalcola importo con la tariffa dello snapshot', () => {
    const cur = e.ok('get', { table: 'Attivita', id: a1.id }).record;
    const b = e.ok('save', { table: 'Attivita', record: { id: a1.id, aggiornato_il: cur.aggiornato_il, durata_min: 61, ora_fine: '' } });
    assert.strictEqual(b.durata_fatt_min, 75); near(b.importo_compenso, 62.5);
    const comp = e.ok('list', { table: 'Compensi' }).rows.find(c => c.attivita_id === a1.id); near(comp.importo_lordo, 62.5);
  });
  test('cambiare la tariffa nel catalogo NON altera le attività storiche', () => {
    e.ok('save', { table: 'Servizi', record: Object.assign({}, oraria, { tariffa: 80 }) });
    const old = e.ok('get', { table: 'Attivita', id: a1.id }).record;
    assert.strictEqual(old.tariffa_snap, 50); near(old.importo_compenso, 62.5);
    // modificare una nota sull'attività storica non riprezza
    const m = e.ok('save', { table: 'Attivita', record: { id: a1.id, aggiornato_il: old.aggiornato_il, note: 'ok' } });
    assert.strictEqual(m.tariffa_snap, 50); near(m.importo_compenso, 62.5);
    // una nuova attività usa la nuova tariffa
    const n = saveAtt(e, { data: '2026-10-14', durata_min: 60, servizio_id: oraria.id });
    assert.strictEqual(n.tariffa_snap, 80); near(n.importo_compenso, 80);
  });
  test('tariffa applicata personalizzata per singola attività', () => {
    const n = e.ok('save', { table: 'Attivita', record: { data: '2026-10-14', durata_min: 60, servizio_id: oraria.id, tariffa_snap: 65 } });
    assert.strictEqual(n.tariffa_snap, 65); near(n.importo_compenso, 65);
  });
  test('validazione server: data errata, durata mancante, riferimento inesistente', () => {
    assert.ok(lastErr(e, 'save', { table: 'Attivita', record: { data: '31/02/2026', durata_min: 10 } }).message.includes('Data non valida'));
    assert.ok(lastErr(e, 'save', { table: 'Attivita', record: { data: '2026-10-10' } }).message.includes('durata'));
    assert.ok(lastErr(e, 'save', { table: 'Attivita', record: { data: '2026-10-10', durata_min: 5, cliente_id: 'SOG-XXXX' } }).message.includes('inesistente'));
  });
  test('attività senza cliente (amministrativa) e senza compenso', () => {
    const a = saveAtt(e, { data: '2026-10-10', durata_min: 25, descrizione: 'Contabilità', categoria: 'amministrazione' });
    assert.strictEqual(a.importo_compenso, ''); assert.strictEqual(a.compenso_tipo, 'nessuno');
    assert.ok(!e.ok('list', { table: 'Compensi' }).rows.some(c => c.attivita_id === a.id));
  });
  test('conflitto di aggiornamento rilevato', () => {
    const cur = e.ok('get', { table: 'Attivita', id: a1.id }).record;
    e.state.now += 5000;
    e.ok('save', { table: 'Attivita', record: { id: a1.id, aggiornato_il: cur.aggiornato_il, note: 'A' } });
    e.state.now += 5000;
    const err = lastErr(e, 'save', { table: 'Attivita', record: { id: a1.id, aggiornato_il: cur.aggiornato_il, note: 'B' } });
    assert.strictEqual(err.code, 'CONFLITTO');
  });
  test('filtri lista attività: per committente, servizio, testo', () => {
    assert.ok(e.ok('list', { table: 'Attivita', filters: { committente_id: silvio.id } }).rows.length >= 2);
    assert.strictEqual(e.ok('list', { table: 'Attivita', filters: { q: 'contabilità' } }).rows.length, 1);
    assert.ok(e.ok('list', { table: 'Attivita', filters: { servizio_id: fisso.id } }).rows.every(r => r.servizio_id === fisso.id));
  });
  test('eliminazione singola con integrità: compenso con pagamento blocca, poi si elimina', () => {
    const a = saveAtt(e, { data: '2026-10-09', durata_min: 60, servizio_id: oraria.id, cliente_id: vos.id });
    const c = e.ok('list', { table: 'Compensi' }).rows.find(x => x.attivita_id === a.id);
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: c.id, importo: 10, metodo: 'contanti', data: '2026-10-10' } });
    assert.strictEqual(lastErr(e, 'remove', { table: 'Attivita', id: a.id }).code, 'VINCOLO');
    const p = e.ok('get', { table: 'Compensi', id: c.id }).pagamenti[0];
    e.ok('remove', { table: 'Pagamenti', id: p.id });
    e.ok('remove', { table: 'Attivita', id: a.id });
    assert.ok(!e.ok('list', { table: 'Compensi' }).rows.some(x => x.id === c.id), 'compenso orfano rimosso');
  });
  test('soggetto/servizio usati non eliminabili', () => {
    assert.strictEqual(lastErr(e, 'remove', { table: 'Soggetti', id: vos.id }).code, 'VINCOLO');
    assert.strictEqual(lastErr(e, 'remove', { table: 'Servizi', id: oraria.id }).code, 'VINCOLO');
  });
  test('nessuna API di svuotamento/azzeramento del database', () => {
    const src = fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.gs')).map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
    assert.ok(!/clearContents|\.clear\(\)|deleteRows|deleteSheet\(sh\)|truncate|azzera|svuota/i.test(src.replace(/Rimosso il foglio vuoto|deleteSheet\(d\)/g, '')), 'trovata una funzione distruttiva');
    assert.strictEqual(e.call('svuota').ok, false);
  });
}

// ------------------------------------------------------------------------------------
section('Opportunità commerciali, spese e trasferte');
{
  const e = fresh();
  const cli = mk.sog(e, 'Pages Italia'), com = mk.sog(e, 'Informativa');
  const promo = mk.srv(e, 'Promozione', 'nessuno', '', { categoria: 'promozione mutualistica' });
  const opp = e.ok('save', { table: 'Opportunita', record: { nome: 'Contratto Pages', cliente_id: cli.id, servizio_id: promo.id, committente_id: com.id, data_apertura: '01/10/2026' } });
  let a1, a2, a3;
  test('più attività sulla stessa opportunità, senza compenso immediato', () => {
    a1 = saveAtt(e, { data: '2026-10-01', durata_min: 50, cliente_id: cli.id, servizio_id: promo.id, opportunita_id: opp.id, descrizione: 'Incontro 1' });
    a2 = saveAtt(e, { data: '2026-10-05', durata_min: 70, cliente_id: cli.id, servizio_id: promo.id, opportunita_id: opp.id });
    a3 = saveAtt(e, { data: '2026-10-08', durata_min: 20, cliente_id: cli.id, servizio_id: promo.id, opportunita_id: opp.id });
    assert.strictEqual(a1.importo_compenso, ''); assert.strictEqual(e.ok('list', { table: 'Compensi' }).rows.length, 0);
  });
  test('spese: costo effettivo 12, addebitato 95, riconosciuto 60 — campi separati', () => {
    const s = e.ok('save', { table: 'Spese', record: { data: '2026-10-05', descrizione: 'Trasferta', categoria: 'trasferta', e_trasferta: 'si', costo_effettivo: '12', importo_addebitato: '95', attivita_id: a2.id, importo_riconosciuto: 60, stato_riconoscimento: 'parziale' } });
    assert.strictEqual(s.costo_effettivo, 12); assert.strictEqual(s.importo_addebitato, 95); assert.strictEqual(s.importo_riconosciuto, 60);
    assert.strictEqual(s.opportunita_id, opp.id, 'eredita l\'opportunità dall\'attività');
    assert.strictEqual(s.committente_id, a2.committente_id);
  });
  test('spesa senza costo effettivo (facoltativo)', () => {
    const s = e.ok('save', { table: 'Spese', record: { data: '2026-10-08', descrizione: 'Parcheggio', importo_addebitato: 5, opportunita_id: opp.id } });
    assert.strictEqual(s.costo_effettivo, ''); assert.strictEqual(s.stato_riconoscimento, 'da_richiedere');
  });
  test('riepilogo opportunità: ore effettive e arrotondate, spese contate una volta', () => {
    const d = e.ok('get', { table: 'Opportunita', id: opp.id });
    assert.strictEqual(d.riepilogo.n_attivita, 3); assert.strictEqual(d.riepilogo.min_eff, 140);
    assert.strictEqual(d.riepilogo.spese_addebitate, 100); assert.strictEqual(d.riepilogo.spese_costo, 12); assert.strictEqual(d.riepilogo.spese_riconosciute, 60);
    assert.strictEqual(d.spese.length, 2);
  });
  test('compenso manuale inserito successivamente e collegato all\'opportunità', () => {
    const c = e.ok('save', { table: 'Compensi', record: { opportunita_id: opp.id, importo_lordo: '1.250,00', data_maturazione: '2026-10-12', descrizione: 'Provvigione contratto', trattamento_fiscale: FORF } });
    assert.strictEqual(c.importo_lordo, 1250); assert.strictEqual(c.committente_id, com.id, 'committente dall\'opportunità');
    const d = e.ok('get', { table: 'Opportunita', id: opp.id });
    assert.strictEqual(d.riepilogo.compenso_maturato, 1250); near(d.riepilogo.tariffa_eff, 1250 / (140 / 60));
    assert.strictEqual(d.compensi.length, 1);
  });
  test('report: la spesa collegata ad attività E opportunità è contata una sola volta', () => {
    const r = e.ok('report', { filters: { periodo: 'tutto' } });
    assert.strictEqual(r.totali.spese_addebitate, 100); assert.strictEqual(r.totali.spese_costo, 12);
    assert.strictEqual(r.totali.trasferte.n, 1); assert.strictEqual(r.totali.trasferte.addebitato, 95); assert.strictEqual(r.totali.trasferte.riconosciuto, 60);
    const ro = r.per_opportunita.find(x => x.id === opp.id); assert.strictEqual(ro.spese_addebitate, 100); assert.strictEqual(ro.min_eff, 140);
    assert.strictEqual(r.totali.compenso, 1250);
  });
  test('opportunità con attività non eliminabile; date incoerenti respinte', () => {
    assert.strictEqual(lastErr(e, 'remove', { table: 'Opportunita', id: opp.id }).code, 'VINCOLO');
    assert.ok(lastErr(e, 'save', { table: 'Opportunita', record: { nome: 'X', cliente_id: cli.id, data_apertura: '2026-10-10', data_chiusura: '2026-10-01' } }).message.includes('precede'));
  });
}

// ------------------------------------------------------------------------------------
section('Compensi, documenti, pagamenti e report fiscali');
{
  const e = fresh();
  const cli = mk.sog(e, 'Cliente A'), pagatore = mk.sog(e, 'Genitore');
  const srv = mk.srv(e, 'Ripetizioni', 'oraria', 40);
  const a = saveAtt(e, { data: '2026-10-10', durata_min: 300, cliente_id: cli.id, servizio_id: srv.id }); // 5h → 200 €
  const comp = e.ok('list', { table: 'Compensi' }).rows[0];
  test('compenso creato dall\'attività: 200 €, da emettere, ritenuta non applicata di default', () => {
    assert.strictEqual(comp.importo_lordo, 200); assert.strictEqual(comp.stato_documento, 'da_emettere'); assert.strictEqual(comp.ritenuta_applica, 'no');
    assert.strictEqual(comp.trattamento_fiscale, FORF); assert.strictEqual(comp.stato_compenso, 'maturato'); assert.strictEqual(comp._v.stage, 'maturato');
    assert.strictEqual(comp._v.stato_incasso, 'da_incassare'); assert.strictEqual(comp._v.residuo, 200);
  });
  test('pagamento parziale e multiplo, saldo residuo automatico, pagatore diverso dal committente', () => {
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: 80, metodo: 'Satispay', data: '2026-10-11', pagatore_id: pagatore.id } });
    let v = e.ok('get', { table: 'Compensi', id: comp.id });
    assert.strictEqual(v._v.stato_incasso, 'parziale'); assert.strictEqual(v._v.residuo, 120); assert.strictEqual(v._v.incassato, 80);
    assert.strictEqual(v.pagamenti[0].pagatore_id, pagatore.id);
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: '120,00', metodo: 'bonifico', data: '2026-10-12' } });
    v = e.ok('get', { table: 'Compensi', id: comp.id });
    assert.strictEqual(v._v.stato_incasso, 'incassato'); assert.strictEqual(v._v.residuo, 0); assert.strictEqual(v.pagamenti.length, 2);
  });
  test('stato documento ≠ stato pagamento: un bonifico non implica una fattura', () => {
    const v = e.ok('get', { table: 'Compensi', id: comp.id });
    assert.strictEqual(v.record.stato_documento, 'da_emettere'); assert.strictEqual(v._v.documentato, 0); assert.strictEqual(v._v.da_documentare, 200);
  });
  test('derivati nella scheda attività: stato documento, stato incasso, metodo, data', () => {
    const d = e.ok('get', { table: 'Attivita', id: a.id })._d;
    assert.strictEqual(d.stato_incasso, 'incassato'); assert.strictEqual(d.stato_documento, 'da_emettere'); assert.strictEqual(d.metodo, 'bonifico'); assert.strictEqual(d.data_incasso, '2026-10-12');
  });
  test('metodo di pagamento non valido e importo zero respinti', () => {
    assert.ok(lastErr(e, 'save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: 5, metodo: 'assegno', data: '2026-10-12' } }).message.includes('Valore non ammesso'));
    assert.ok(lastErr(e, 'save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: 0, metodo: 'contanti', data: '2026-10-12' } }).message.includes('≥'));
  });
  test('documento parziale poi completo → stato «emesso»', () => {
    e.ok('save', { table: 'Documenti', record: { compenso_id: comp.id, numero: '1/2026', data: '2026-10-13', importo: 100, tipo: 'fattura' } });
    let v = e.ok('get', { table: 'Compensi', id: comp.id });
    assert.strictEqual(v._v.documentato, 100); assert.strictEqual(v._v.da_documentare, 100); assert.strictEqual(v.record.stato_documento, 'parziale'); assert.strictEqual(v._v.stage, 'incassato', 'già pagato per intero');
    const d2 = e.ok('save', { table: 'Documenti', record: { compenso_id: comp.id, numero: '2/2026', data: '2026-10-14', importo: 100 } });
    v = e.ok('get', { table: 'Compensi', id: comp.id });
    assert.strictEqual(v._v.documentato, 200); assert.strictEqual(v.record.stato_documento, 'emesso');
    e.ok('remove', { table: 'Documenti', id: d2.id });
    assert.strictEqual(e.ok('get', { table: 'Compensi', id: comp.id }).record.stato_documento, 'parziale');
  });
  test('pagamento oltre il compenso: salvato ma con avviso', () => {
    const p = e.ok('save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: 10, metodo: 'contanti', data: '2026-10-15' } });
    assert.ok(p._avvisi.length === 1);
    assert.strictEqual(e.ok('get', { table: 'Compensi', id: comp.id })._v.eccedenza, 10);
    e.ok('remove', { table: 'Pagamenti', id: p.id });
  });
  test('report: maturato / documentato / incassato distinti; accantonamento 25% lordo; ritenuta solo se scelta', () => {
    const b = saveAtt(e, { data: '2026-10-12', durata_min: 60, cliente_id: cli.id, servizio_id: srv.id }); // 40 €
    const cb = e.ok('list', { table: 'Compensi' }).rows.find(c => c.attivita_id === b.id);
    e.ok('save', { table: 'Compensi', record: Object.assign({}, cb, { trattamento_fiscale: RIT, aggiornato_il: cb.aggiornato_il }) });
    const t = e.ok('report', { filters: { periodo: 'tutto' } }).totali;
    assert.strictEqual(t.compenso, 240); assert.strictEqual(t.documentato, 100); assert.strictEqual(t.incassato, 200); assert.strictEqual(t.residuo, 40);
    assert.strictEqual(t.da_documentare, 140); assert.strictEqual(t.accantonamento, 50, '25% solo sul forfettario (200 €); 0% con ritenuta'); assert.strictEqual(t.ritenuta_stimata, 8);
    assert.strictEqual(t.min_eff, 360); assert.strictEqual(t.perc_fatturabile, 100); near(t.tariffa_eff, 240 / 6);
    assert.strictEqual(t.incassi_periodo, 200);
  });
  test('compenso «previsto» non entra nel maturato né nel residuo', () => {
    e.ok('save', { table: 'Compensi', record: { importo_lordo: 500, data_maturazione: '2026-10-20', stato_compenso: 'previsto', committente_id: cli.id, trattamento_fiscale: FORF } });
    const t = e.ok('report', { filters: { periodo: 'tutto' } }).totali;
    assert.strictEqual(t.compenso, 240); assert.strictEqual(t.compensi_previsti, 500);
  });
  test('filtri periodo e committente', () => {
    const r = e.ok('report', { filters: { periodo: 'custom', from: '2026-10-12', to: '2026-10-31' } }).totali;
    assert.strictEqual(r.compenso, 40);
    const r2 = e.ok('report', { filters: { periodo: 'tutto', committente_id: pagatore.id } }).totali;
    assert.strictEqual(r2.compenso, 0, 'il pagatore non è il committente');
    const r3 = e.ok('report', { filters: { periodo: 'tutto', cliente_id: cli.id } }).totali;
    assert.strictEqual(r3.compenso, 240);
  });
  test('dashboard: ore oggi/settimana/mese e serie', () => {
    e.state.now = Date.parse('2026-10-12T10:00:00Z');
    const d = e.ok('dashboard', { filters: { periodo: 'mese' } });
    assert.strictEqual(d.ore.oggi, 60); assert.strictEqual(d.ore.settimana, 60); assert.strictEqual(d.ore.mese, 360);
    assert.strictEqual(d.serie_settimane.length, 8); assert.strictEqual(d.serie_mesi.length, 6);
    assert.strictEqual(d.serie_mesi[5].min_eff, 360); assert.ok(d.recenti.length >= 2);
    assert.ok(d.report.per_cliente.length >= 1 && d.report.per_servizio.length >= 1);
  });
  test('impostazioni: percentuali del trattamento fiscale modificabili e validate', () => {
    const reg = JSON.parse(e.run('readSettings_()').regimi_fiscali);
    reg[0].accantonamento_pct = 30;
    e.ok('saveSettings', { values: { regimi_fiscali: JSON.stringify(reg) } });
    assert.strictEqual(e.ok('report', { filters: { periodo: 'tutto' } }).totali.accantonamento, 60);
    reg[0].accantonamento_pct = 150;
    assert.strictEqual(lastErr(e, 'saveSettings', { values: { regimi_fiscali: JSON.stringify(reg) } }).code, 'VALIDAZIONE');
  });
  test('un trattamento fiscale in uso non si può eliminare né rinominare', () => {
    const reg = JSON.parse(e.run('readSettings_()').regimi_fiscali);
    const renamed = reg.map((r) => r.nome === FORF ? Object.assign({}, r, { nome: 'Forfettario nuovo' }) : r);
    assert.ok(lastErr(e, 'saveSettings', { values: { regimi_fiscali: JSON.stringify(renamed) } }).message.includes('in uso'));
    const added = reg.concat([{ nome: 'Estero', fattura: 'si', accantonamento_pct: 10, ritenuta_pct: null }]);
    e.ok('saveSettings', { values: { regimi_fiscali: JSON.stringify(added) } });
  });
}

// ------------------------------------------------------------------------------------
section('Catalogo servizi, trattamento fiscale e serbatoi del compenso');
{
  const e = fresh();
  const cli = mk.sog(e, 'Cliente');
  const srvF = mk.srv(e, 'Consulenza', 'oraria', 50, { codice: 'CONS-01' });
  const srvN = mk.srv(e, 'Ripetizione', 'oraria', 25, { codice: 'RIP-01', trattamento_fiscale: NOFAT });
  const srvR = mk.srv(e, 'Docenza', 'oraria', 100, { codice: 'DOC-01', trattamento_fiscale: RIT });
  test('servizio: codice univoco (maiuscole ignorate), trattamento predefinito forfettario, solo voci dell\'elenco', () => {
    assert.ok(lastErr(e, 'save', { table: 'Servizi', record: { nome: 'X', modalita_prezzo: 'oraria', tariffa: 1, codice: 'cons-01', trattamento_fiscale: FORF } }).message.includes('già usato'));
    assert.ok(lastErr(e, 'save', { table: 'Servizi', record: { nome: 'X', modalita_prezzo: 'oraria', tariffa: 1, codice: 'A B' , trattamento_fiscale: FORF } }).message.includes('solo lettere'));
    const dflt = e.ok('save', { table: 'Servizi', record: { nome: 'Senza regime scelto', modalita_prezzo: 'oraria', tariffa: 1 } });
    assert.strictEqual(dflt.trattamento_fiscale, FORF, 'predefinito: fattura in regime forfettario');
    assert.ok(lastErr(e, 'save', { table: 'Servizi', record: { nome: 'X', modalita_prezzo: 'oraria', tariffa: 1, trattamento_fiscale: 'Inventato' } }).message.includes('non presente'));
    e.ok('save', { table: 'Servizi', record: { nome: 'Riunione interna', modalita_prezzo: 'nessuno' } }); // senza compenso: nessun regime richiesto
  });
  test('il titolo dell\'attività è il nome del prodotto scelto a catalogo', () => {
    const a = saveAtt(e, { data: '2026-10-10', durata_min: 60, cliente_id: cli.id, servizio_id: srvF.id });
    assert.strictEqual(a.descrizione, 'Consulenza'); assert.strictEqual(a.trattamento_fiscale, FORF); assert.strictEqual(a.fatturabile, 'si');
    assert.strictEqual(e.ok('list', { table: 'Compensi' }).rows[0].descrizione, 'Consulenza');
  });
  test('stato del compenso: maturato se la data è passata o oggi, previsto se futura; modificabile', () => {
    e.state.now = Date.parse('2026-10-14T09:00:00Z');
    const past = saveAtt(e, { data: '2026-10-13', durata_min: 60, servizio_id: srvF.id });
    const fut = saveAtt(e, { data: '2026-10-20', durata_min: 60, servizio_id: srvF.id });
    const cs = () => e.ok('list', { table: 'Compensi' }).rows;
    assert.strictEqual(cs().find((c) => c.attivita_id === past.id)._v.stage, 'maturato');
    const cf = cs().find((c) => c.attivita_id === fut.id);
    assert.strictEqual(cf.stato_compenso, 'previsto'); assert.strictEqual(cf._v.stage, 'previsto'); assert.strictEqual(cf._v.stato_documento, '');
    const upd = e.ok('save', { table: 'Attivita', record: { id: fut.id, aggiornato_il: fut.aggiornato_il, stato_compenso: 'maturato' } });
    assert.strictEqual(cs().find((c) => c.attivita_id === fut.id).stato_compenso, 'maturato');
    const d = e.ok('get', { table: 'Attivita', id: upd.id })._d; assert.strictEqual(d.stato_compenso, 'maturato');
  });
  test('serbatoi con fattura: maturato → documentato → incassato; da incassare = maturato + documentato', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 120, servizio_id: srvF.id }); // 100 €
    const c = () => e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id);
    assert.strictEqual(c()._v.stage, 'maturato'); assert.strictEqual(c()._v.stato_documento, 'da_emettere'); assert.strictEqual(c()._v.da_documentare, 100);
    e.ok('save', { table: 'Documenti', record: { compenso_id: c().id, importo: 100, numero: '1', data: '2026-10-13' } });
    assert.strictEqual(c()._v.stage, 'documentato'); assert.strictEqual(c()._v.stato_documento, 'emesso'); assert.strictEqual(c()._v.da_documentare, 0);
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: c().id, importo: 40, metodo: 'bonifico', data: '2026-10-14' } });
    assert.strictEqual(c()._v.stage, 'documentato'); assert.strictEqual(c()._v.stato_incasso, 'parziale');
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: c().id, importo: 60, metodo: 'bonifico', data: '2026-10-14' } });
    assert.strictEqual(c()._v.stage, 'incassato');
  });
  test('«Nessuna fattura»: niente documento, resta maturato finché non è pagato; nessun importo da documentare', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 60, servizio_id: srvN.id }); // 25 €
    const c = () => e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id);
    assert.strictEqual(a.fatturabile, 'no'); assert.strictEqual(c()._v.stato_documento, 'nessuna_fattura'); assert.strictEqual(c()._v.stage, 'maturato'); assert.strictEqual(c()._v.da_documentare, 0);
    assert.strictEqual(c()._v.accantonamento, 0);
    e.ok('save', { table: 'Pagamenti', record: { compenso_id: c().id, importo: 25, metodo: 'contanti', data: '2026-10-14' } });
    assert.strictEqual(c()._v.stage, 'incassato');
  });
  test('accantonamento 25% solo con regime forfettario; ritenuta dal regime e modificabile; altrimenti 0', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 60, servizio_id: srvR.id }); // 100 € con ritenuta 20%
    const v = e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id)._v;
    assert.strictEqual(v.accantonamento, 0); assert.strictEqual(v.ritenuta, 20); assert.strictEqual(v.ritenuta_pct, 20);
    const b = saveAtt(e, { data: '2026-10-12', durata_min: 60, servizio_id: srvF.id });
    const vb = e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === b.id)._v;
    assert.strictEqual(vb.accantonamento, 12.5); assert.strictEqual(vb.ritenuta, 0);
    // override % sul compenso
    const cb = e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id);
    e.ok('save', { table: 'Compensi', record: Object.assign({}, cb, { ritenuta_pct: 15, accantonamento_pct: 10 }) });
    const v2 = e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id)._v;
    assert.strictEqual(v2.ritenuta, 15); assert.strictEqual(v2.accantonamento, 10);
    // ritenuta allo 0%: equivale a nessuna ritenuta e non risulta «applicata»
    e.ok('save', { table: 'Compensi', record: Object.assign({}, cb, { ritenuta_pct: 0, aggiornato_il: e.ok('get', { table: 'Compensi', id: cb.id }).record.aggiornato_il }) });
    const z = e.ok('get', { table: 'Compensi', id: cb.id }); assert.strictEqual(z.record.ritenuta_applica, 'no'); assert.strictEqual(z._v.ritenuta, 0); assert.strictEqual(z._v.ritenuta_pct, null);
  });
  test('trattamento fiscale modificabile sulla singola attività (e il compenso lo segue)', () => {
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 60, servizio_id: srvF.id, trattamento_fiscale: NOFAT });
    assert.strictEqual(a.trattamento_fiscale, NOFAT);
    const c = e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id);
    assert.strictEqual(c.trattamento_fiscale, NOFAT); assert.strictEqual(c._v.stato_documento, 'nessuna_fattura');
    const back = e.ok('save', { table: 'Attivita', record: { id: a.id, aggiornato_il: a.aggiornato_il, trattamento_fiscale: FORF } });
    assert.strictEqual(e.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id)._v.stato_documento, 'da_emettere');
  });
  test('attività con compenso ma senza trattamento: usa il predefinito (forfettario); un nome non in elenco è respinto', () => {
    const noReg = e.ok('save', { table: 'Servizi', record: { nome: 'Ibrido', modalita_prezzo: 'nessuno' } });
    assert.strictEqual(noReg.trattamento_fiscale, '', 'servizio senza compenso: nessun trattamento');
    const a = saveAtt(e, { data: '2026-10-12', durata_min: 60, servizio_id: noReg.id, tariffa_snap: 30, importo_manuale: true, importo_compenso: 30 });
    assert.strictEqual(a.trattamento_fiscale, FORF); assert.strictEqual(a.fatturabile, 'si');
    const err = lastErr(e, 'save', { table: 'Attivita', record: { data: '2026-10-12', durata_min: 60, servizio_id: noReg.id, importo_manuale: true, importo_compenso: 30, trattamento_fiscale: 'Inventato' } });
    assert.ok(err.message.includes('non presente'));
  });
  test('compenso manuale (da opportunità): trattamento obbligatorio, descrizione dal servizio', () => {
    const opp = e.ok('save', { table: 'Opportunita', record: { nome: 'Contratto X', cliente_id: cli.id, servizio_id: srvF.id } });
    assert.ok(lastErr(e, 'save', { table: 'Compensi', record: { opportunita_id: opp.id, importo_lordo: 500, trattamento_fiscale: 'Inventato' } }).message.includes('non presente'));
    const c = e.ok('save', { table: 'Compensi', record: { opportunita_id: opp.id, importo_lordo: 500, stato_compenso: 'maturato' } }); // trattamento vuoto → predefinito
    assert.strictEqual(c.trattamento_fiscale, FORF);
    assert.strictEqual(c.descrizione, 'Consulenza'); assert.strictEqual(c.stato_documento, 'da_emettere');
    assert.strictEqual(e.ok('get', { table: 'Opportunita', id: opp.id }).record.categoria, 'consulenza' === srvF.categoria ? 'consulenza' : srvF.categoria || '');
  });
}

// ------------------------------------------------------------------------------------
section('Operazioni in blocco');
{
  const e = fresh();
  e.state.now = Date.parse('2026-10-14T09:00:00Z');
  const a1c = mk.sog(e, 'Cliente Uno'), a2c = mk.sog(e, 'Cliente Due', { committente_predefinito_id: a1c.id });
  const cons = mk.srv(e, 'Consulenza', 'oraria', 50), alt = mk.srv(e, 'Docenza', 'oraria', 100, { trattamento_fiscale: RIT });
  const acts = [1, 2, 3, 4].map((i) => saveAtt(e, { data: '2026-10-0' + i, durata_min: 60, cliente_id: a1c.id, servizio_id: cons.id }));
  const comps = () => e.ok('list', { table: 'Compensi' }).rows;
  const ids = acts.map((a) => a.id);
  test('modifica in blocco: cambia servizio a più attività, importi e trattamento ricalcolati', () => {
    const r = e.ok('bulkUpdate', { table: 'Attivita', ids: ids.slice(0, 3), changes: { servizio_id: alt.id } });
    assert.strictEqual(r.aggiornati, 3); assert.deepStrictEqual(r.errori, []);
    const list = e.ok('list', { table: 'Attivita' }).rows;
    list.filter((a) => ids.slice(0, 3).includes(a.id)).forEach((a) => { assert.strictEqual(a.servizio_id, alt.id); assert.strictEqual(a.importo_compenso, 100); assert.strictEqual(a.trattamento_fiscale, RIT); assert.strictEqual(a.descrizione, 'Docenza'); });
    assert.strictEqual(list.find((a) => a.id === ids[3]).servizio_id, cons.id, 'non selezionata: invariata');
    assert.strictEqual(comps().filter((c) => c.trattamento_fiscale === RIT).length, 3);
  });
  test('modifica in blocco: stato del compenso (previsto) e campo svuotato', () => {
    e.ok('bulkUpdate', { table: 'Attivita', ids: ids.slice(0, 2), changes: { stato_compenso: 'previsto', note: '' } });
    assert.strictEqual(comps().filter((c) => c.stato_compenso === 'previsto').length, 2);
  });
  test('cambiando il cliente il committente segue; se lo indichi, vince quello indicato', () => {
    e.ok('bulkUpdate', { table: 'Attivita', ids: [ids[0], ids[1]], changes: { cliente_id: a2c.id } });
    let l = e.ok('list', { table: 'Attivita' }).rows.find((a) => a.id === ids[0]);
    assert.strictEqual(l.cliente_id, a2c.id); assert.strictEqual(l.committente_id, a1c.id, 'committente abituale di Cliente Due');
    e.ok('bulkUpdate', { table: 'Attivita', ids: [ids[0]], changes: { cliente_id: a2c.id, committente_id: a2c.id } });
    l = e.ok('list', { table: 'Attivita' }).rows.find((a) => a.id === ids[0]); assert.strictEqual(l.committente_id, a2c.id);
  });
  test('tutto o niente: se un elemento non è valido non viene modificato nulla', () => {
    const before = JSON.stringify(e.ok('list', { table: 'Attivita' }).rows.map((a) => [a.id, a.note, a.data]));
    const err = lastErr(e, 'bulkUpdate', { table: 'Attivita', ids, changes: { data: '31/02/2026' } });
    assert.strictEqual(err.code, 'VALIDAZIONE'); assert.ok(err.message.includes('Non è stato modificato nulla'));
    assert.strictEqual(err.details.length, 4);
    assert.strictEqual(JSON.stringify(e.ok('list', { table: 'Attivita' }).rows.map((a) => [a.id, a.note, a.data])), before);
  });
  test('campi non ammessi e selezione vuota respinti', () => {
    assert.ok(lastErr(e, 'bulkUpdate', { table: 'Attivita', ids, changes: { importo_compenso: 5 } }).message.includes('non modificabile'));
    assert.ok(lastErr(e, 'bulkUpdate', { table: 'Attivita', ids: [], changes: { note: 'x' } }).message.includes('Nessun elemento'));
    assert.ok(lastErr(e, 'bulkUpdate', { table: 'Attivita', ids, changes: {} }).message.includes('Nessun campo'));
    assert.ok(lastErr(e, 'bulkUpdate', { table: 'Timer', ids: ['x'], changes: { nota: 'x' } }).message.includes('non disponibile'));
  });
  test('fattura e incasso in blocco: solo compensi maturati; saltati i previsti', () => {
    const f = e.ok('bulkFattura', { ids, by: 'attivita', data: '2026-10-14', numero: '7/2026' });
    assert.strictEqual(f.emesse, 2, 'le due maturate'); assert.strictEqual(f.saltati.length, 2);
    assert.ok(comps().filter((c) => c._v.stage === 'documentato').length === 2);
    assert.ok(comps().filter((c) => c.stato_compenso === 'maturato').every((c) => c._v.stato_documento === 'emesso'));
    const again = lastErr(e, 'bulkFattura', { ids, by: 'attivita', data: '2026-10-14' });
    assert.strictEqual(again.code, 'VALIDAZIONE', 'già documentati');
    const p = e.ok('bulkIncasso', { ids, by: 'attivita', data: '2026-10-15', metodo: 'bonifico' });
    assert.strictEqual(p.registrati, 2);
    assert.strictEqual(comps().filter((c) => c._v.stage === 'incassato').length, 2);
    assert.ok(lastErr(e, 'bulkIncasso', { ids, by: 'attivita', data: '2026-10-15', metodo: 'assegno' }).code === 'VALIDAZIONE');
  });
  test('incasso in blocco con metodo non valido non scrive nulla', () => {
    const n = e.run(`readTable_('Pagamenti').length`);
    lastErr(e, 'bulkIncasso', { ids: comps().map((c) => c.id), by: 'compensi', data: '2026-10-15', metodo: 'assegno' });
    assert.strictEqual(e.run(`readTable_('Pagamenti').length`), n);
  });
  test('modifica in blocco di compensi, soggetti, servizi, opportunità e spese', () => {
    const cs = comps().map((c) => c.id);
    e.ok('bulkUpdate', { table: 'Compensi', ids: cs, changes: { trattamento_fiscale: NOFAT } });
    assert.ok(comps().every((c) => c.trattamento_fiscale === NOFAT && c._v.stato_documento === (c.stato_compenso === 'maturato' ? 'nessuna_fattura' : '')));
    e.ok('bulkUpdate', { table: 'Soggetti', ids: [a1c.id, a2c.id], changes: { attivo: 'no' } });
    assert.ok(e.ok('list', { table: 'Soggetti' }).rows.every((s) => s.attivo === 'no'));
    e.ok('bulkUpdate', { table: 'Servizi', ids: [cons.id, alt.id], changes: { categoria: 'consulenza', tariffa: 60 } });
    assert.ok(e.ok('list', { table: 'Servizi' }).rows.every((s) => s.categoria === 'consulenza' && s.tariffa === 60));
    const o = [1, 2].map((i) => e.ok('save', { table: 'Opportunita', record: { nome: 'Opp ' + i, cliente_id: a1c.id } }));
    e.ok('bulkUpdate', { table: 'Opportunita', ids: o.map((x) => x.id), changes: { stato: 'vinta', data_chiusura: '2026-10-14' } });
    assert.ok(e.ok('list', { table: 'Opportunita' }).rows.every((x) => x.stato === 'vinta'));
    const sp = [1, 2].map((i) => e.ok('save', { table: 'Spese', record: { data: '2026-10-1' + i, descrizione: 'S' + i, importo_addebitato: 10 } }));
    e.ok('bulkUpdate', { table: 'Spese', ids: sp.map((x) => x.id), changes: { stato_riconoscimento: 'riconosciuta', importo_riconosciuto: 10, e_trasferta: 'si' } });
    assert.ok(e.ok('list', { table: 'Spese' }).rows.every((x) => x.stato_riconoscimento === 'riconosciuta' && x.e_trasferta === 'si'));
    const del = e.ok('bulkRemove', { table: 'Spese', ids: sp.map((x) => x.id) });
    assert.strictEqual(del.eliminati, 2);
  });
  test('eliminazione in blocco: elimina quelli liberi, segnala quelli bloccati con il motivo', () => {
    const r = e.ok('bulkRemove', { table: 'Soggetti', ids: [a1c.id, a2c.id] });
    assert.strictEqual(r.eliminati, 0); assert.strictEqual(r.bloccati.length, 2); assert.ok(r.bloccati[0].messaggio.includes('usato'));
    const x = e.ok('bulkRemove', { table: 'Attivita', ids: [ids[3], ids[2]] });
    assert.strictEqual(x.eliminati + x.bloccati.length, 2);
    const free = [saveAtt(e, { data: '2026-10-05', durata_min: 30, servizio_id: cons.id }), saveAtt(e, { data: '2026-10-06', durata_min: 30, servizio_id: cons.id })];
    const y = e.ok('bulkRemove', { table: 'Attivita', ids: free.map((a) => a.id) });
    assert.strictEqual(y.eliminati, 2); assert.ok(!comps().some((c) => free.some((a) => a.id === c.attivita_id)), 'compensi collegati rimossi');
  });
}

// ------------------------------------------------------------------------------------
section('Anticipi, colori delle categorie, indirizzi, migrazioni');
{
  const e = fresh();
  e.state.now = Date.parse('2026-10-14T09:00:00Z');
  const sil = mk.sog(e, 'Silvio (committente)', { ruoli: 'committente' });
  const voss = mk.sog(e, 'Voss', { committente_predefinito_id: sil.id });
  const cosma = mk.sog(e, 'Cosma', { committente_predefinito_id: sil.id });
  const srv = mk.srv(e, 'Consulenza', 'oraria', 100, { codice: 'C1' });
  const mkAct = (data, cli, min) => saveAtt(e, { data, durata_min: min, cliente_id: cli.id, servizio_id: srv.id });
  const aC = mkAct('2026-04-01', cosma, 60);            // 100 € Cosma (più vecchio)
  const a1 = mkAct('2026-06-26', voss, 120);            // 200 €
  const a2 = mkAct('2026-06-29', voss, 120);            // 200 €
  const a3 = mkAct('2026-07-06', voss, 60);             // 100 €
  const comps = () => e.ok('list', { table: 'Compensi' }).rows;
  const cOf = (a) => comps().find((c) => c.attivita_id === a.id);
  let ant;
  test('anticipo: creazione con validazioni (importo > 0, metodo dell\'elenco, committente obbligatorio)', () => {
    assert.ok(lastErr(e, 'save', { table: 'Anticipi', record: { committente_id: sil.id, importo: 0, metodo: 'bonifico', data: '2026-08-24' } }).message.includes('≥'));
    assert.ok(lastErr(e, 'save', { table: 'Anticipi', record: { importo: 100, metodo: 'bonifico', data: '2026-08-24' } }).message.includes('committente'));
    assert.ok(lastErr(e, 'save', { table: 'Anticipi', record: { committente_id: sil.id, importo: 100, metodo: 'assegno', data: '2026-08-24' } }).message.includes('Valore non ammesso'));
    ant = e.ok('save', { table: 'Anticipi', record: { committente_id: sil.id, cliente_id: voss.id, importo: 450, metodo: 'bonifico', data: '2026-08-24', fattura_data: '2026-08-24', fattura_numero: 'AC1' } });
    const l = e.ok('list', { table: 'Anticipi', filters: { aperti: true } }).rows; assert.strictEqual(l[0]._u.residuo, 450);
    assert.strictEqual(e.ok('report', { filters: { periodo: 'tutto' } }).totali.anticipi_residuo, 450);
  });
  test('assegnazione: compensi più vecchi del cliente indicato, quota parziale sull\'ultimo, fattura e incasso contati', () => {
    const r = e.ok('anticipoAlloca', { anticipo_id: ant.id });
    assert.strictEqual(r.assegnati, 3); assert.strictEqual(r.importo, 450); assert.strictEqual(r.residuo, 0);
    assert.deepStrictEqual(r.dettaglio.map((x) => x.quota), [200, 200, 50]);
    const c1 = cOf(a1)._v, c3 = cOf(a3)._v;
    assert.strictEqual(c1.stage, 'incassato'); assert.strictEqual(c1.documentato, 200);
    assert.strictEqual(c3.incassato, 50); assert.strictEqual(c3.stato_incasso, 'parziale'); assert.strictEqual(c3.documentato, 50);
    assert.strictEqual(cOf(aC)._v.incassato, 0, 'non è di Voss: non toccato');
    const pays = e.run(`readTable_('Pagamenti')`); assert.ok(pays.every((p) => p.anticipo_id === ant.id && p.data === '2026-08-24' && p.metodo === 'bonifico'));
    const docs = e.run(`readTable_('Documenti')`); assert.ok(docs.length === 3 && docs.every((d) => d.numero === 'AC1' && d.data === '2026-08-24' && d.stato === 'emesso'));
    assert.strictEqual(e.ok('list', { table: 'Anticipi' }).rows[0]._u.residuo, 0);
    assert.strictEqual(e.ok('report', { filters: { periodo: 'tutto' } }).totali.anticipi_residuo, 0);
    assert.strictEqual(lastErr(e, 'anticipoAlloca', { anticipo_id: ant.id }).code, 'VALIDAZIONE', 'già assegnato per intero');
  });
  test('un anticipo assegnato non si elimina; l\'importo non scende sotto il già assegnato; «annulla assegnazioni» ripristina tutto', () => {
    assert.strictEqual(lastErr(e, 'remove', { table: 'Anticipi', id: ant.id }).code, 'VINCOLO');
    const cur = e.ok('get', { table: 'Anticipi', id: ant.id });
    assert.strictEqual(cur.assegnazioni.length, 3);
    assert.ok(lastErr(e, 'save', { table: 'Anticipi', record: Object.assign({}, cur.record, { importo: 300 }) }).message.includes('già stato assegnato'));
    const r = e.ok('anticipoRilascia', { id: ant.id }); assert.deepStrictEqual([r.pagamenti, r.documenti], [3, 3]);
    assert.strictEqual(cOf(a1)._v.stage, 'maturato'); assert.strictEqual(cOf(a1)._v.documentato, 0);
    assert.strictEqual(e.ok('list', { table: 'Anticipi' }).rows[0]._u.residuo, 450);
  });
  test('assegnazione a compensi scelti (da attività) e anticipo non fatturato: solo incasso', () => {
    const a2n = e.ok('save', { table: 'Anticipi', record: { committente_id: sil.id, importo: 1000, metodo: 'contanti', data: '2026-09-01' } });
    const r = e.ok('bulkAlloca', { ids: [aC.id, a1.id], by: 'attivita', anticipo_id: a2n.id });
    assert.strictEqual(r.assegnati, 2); assert.strictEqual(r.importo, 300);
    assert.strictEqual(cOf(aC)._v.stage, 'incassato'); assert.strictEqual(cOf(aC)._v.documentato, 0, 'anticipo non fatturato: nessun documento');
    assert.strictEqual(e.ok('list', { table: 'Anticipi', filters: { aperti: true } }).rows.find((a) => a.id === a2n.id)._u.residuo, 700);
  });
  test('committente con anticipi non eliminabile; backup JSON include gli anticipi e si ripristina', () => {
    assert.strictEqual(lastErr(e, 'remove', { table: 'Soggetti', id: sil.id }).code, 'VINCOLO');
    const b = JSON.parse(e.ok('exportJson').text); assert.strictEqual(b.conteggi.Anticipi, 2);
    const f = fresh(); const p = f.ok('jsonCommit', { text: JSON.stringify(b) });
    assert.strictEqual(p.esito, 'completata'); assert.strictEqual(f.ok('list', { table: 'Anticipi' }).rows.length, 2);
    assert.deepStrictEqual(f.ok('report', { filters: { periodo: 'tutto' } }).totali, e.ok('report', { filters: { periodo: 'tutto' } }).totali);
  });
  test('colori delle categorie: dieci tinte predefinite, validazione del formato', () => {
    const c = JSON.parse(e.run('readSettings_()').colori_categorie);
    assert.strictEqual(Object.keys(c).length, 10); assert.strictEqual(new Set(Object.values(c)).size, 10, 'tutte diverse');
    e.ok('saveSettings', { values: { colori_categorie: JSON.stringify(Object.assign({}, c, { nuova: '#112233' })) } });
    assert.strictEqual(JSON.parse(e.run('readSettings_()').colori_categorie).nuova, '#112233');
    assert.strictEqual(lastErr(e, 'saveSettings', { values: { colori_categorie: JSON.stringify({ x: 'rosso' }) } }).code, 'VALIDAZIONE');
  });
  test('indirizzo del cliente: campi salvati e rilasciati', () => {
    const s = e.ok('save', { table: 'Soggetti', record: { nome: 'Con indirizzo', indirizzo: 'Via Roma 1', cap: '20121', citta: 'Milano', provincia: 'MI' } });
    const got = e.ok('list', { table: 'Soggetti', filters: { q: 'con indirizzo' } }).rows[0];
    assert.deepStrictEqual([got.indirizzo, got.cap, got.citta, got.provincia], ['Via Roma 1', '20121', 'Milano', 'MI']);
  });
  test('migrazione: categoria di spesa «carburante» → «energia» (impostazioni e spese), idempotente', () => {
    const f = fresh();
    f.run(`(function(){ var sh = sheet_(SETTINGS_SHEET); var v = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues(); for (var i = 0; i < v.length; i++) if (v[i][0] === 'categorie_spesa') sh.getRange(i + 2, 2).setValue('trasferta,carburante,pedaggio'); })()`);
    f.ok('save', { table: 'Spese', record: { data: '2026-10-12', descrizione: 'Pieno', categoria: 'carburante', costo_effettivo: 6 } });
    const r = f.ok('setup'); assert.ok(r.log.some((x) => x.includes('energia')));
    assert.strictEqual(f.run('readSettings_()').categorie_spesa, 'trasferta,energia,pedaggio');
    assert.strictEqual(f.ok('list', { table: 'Spese' }).rows[0].categoria, 'energia');
    assert.ok(f.ok('setup').log[0].includes('già a posto'), 'seconda esecuzione: nessuna modifica');
  });
}

// ------------------------------------------------------------------------------------
section('Report sintetico dei compensi');
{
  const e = fresh();
  e.state.now = Date.parse('2026-10-14T09:00:00Z');
  const sil = mk.sog(e, 'Silvio', { ruoli: 'committente' });
  const voss = mk.sog(e, 'Voss', { committente_predefinito_id: sil.id });
  const cosma = mk.sog(e, 'Cosma', { committente_predefinito_id: sil.id });
  const hr = mk.srv(e, 'Consulenza', 'oraria', 100, { codice: 'C1' });
  const gg = mk.srv(e, 'Giornata', 'giornaliera', 400, { codice: 'G1', durata_giornata_min: 480 });
  saveAtt(e, { data: '2026-06-01', durata_min: 90, cliente_id: voss.id, servizio_id: hr.id });
  saveAtt(e, { data: '2026-06-02', durata_min: 60, cliente_id: voss.id, servizio_id: hr.id });
  saveAtt(e, { data: '2026-06-03', durata_min: 480, quantita: 2, cliente_id: cosma.id, servizio_id: gg.id });
  test('filtro compensi per cliente', () => {
    assert.strictEqual(e.ok('list', { table: 'Compensi', filters: { cliente_id: voss.id } }).rows.length, 2);
    assert.strictEqual(e.ok('list', { table: 'Compensi', filters: { cliente_id: cosma.id } }).rows.length, 1);
  });
  test('report: raggruppa per codice e tariffa, ore e giornate, totale, CSV', () => {
    const r = e.ok('reportCompensi', { filters: {} });
    const c1 = r.gruppi.find((g) => g.codice === 'C1'), g1 = r.gruppi.find((g) => g.codice === 'G1');
    assert.strictEqual(c1.n, 2); assert.strictEqual(c1.ore, 2.5); assert.strictEqual(c1.tariffa, 100); assert.strictEqual(c1.importo, 250);
    assert.strictEqual(g1.giornate, 2); assert.strictEqual(g1.ore, 16); assert.strictEqual(g1.importo, 800);
    assert.strictEqual(r.totali.importo, 1050); assert.strictEqual(r.totali.n, 3);
    assert.ok(r.csv.includes('TOTALE') && r.csv.includes('1050') && r.filename.endsWith('.csv'));
  });
  test('report: solo i compensi selezionati e i filtri; vuoto → errore', () => {
    const rows = e.ok('list', { table: 'Compensi', filters: { cliente_id: cosma.id } }).rows;
    const r = e.ok('reportCompensi', { filters: {}, ids: [rows[0].id] });
    assert.strictEqual(r.totali.importo, 800); assert.strictEqual(r.gruppi.length, 1);
    assert.strictEqual(e.ok('reportCompensi', { filters: { cliente_id: voss.id } }).totali.importo, 250);
    assert.strictEqual(lastErr(e, 'reportCompensi', { filters: { cliente_id: 'XXX' } }).code, 'VALIDAZIONE');
  });
}

// ------------------------------------------------------------------------------------
section('Timer: cronometro e countdown');
{
  const e = fresh();
  const cli = mk.sog(e, 'C'); const srv = mk.srv(e, 'Consulenza', 'oraria', 60);
  e.state.now = Date.parse('2026-10-14T08:00:00Z'); // 10:00 a Roma
  let t;
  test('avvio senza cliente possibile; durata calcolata dagli istanti salvati', () => {
    t = e.ok('timerStart', { tipo: 'cronometro', nota: 'Admin' }).attivo;
    assert.strictEqual(t.stato, 'in_corso'); assert.strictEqual(t.cliente_id, '');
    e.state.now += 10 * 60000;
    assert.strictEqual(e.ok('timerGet').attivo.elapsed_ms, 600000);
  });
  test('doppio avvio non crea un secondo timer', () => {
    const r = e.ok('timerStart', { tipo: 'cronometro' }); assert.strictEqual(r.gia_attivo, true);
    assert.strictEqual(e.run(`readTable_('Timer').length`), 1);
  });
  test('pausa: il tempo in pausa non conta; ripresa', () => {
    e.ok('timerPause', {}); e.state.now += 30 * 60000;
    assert.strictEqual(e.ok('timerGet').attivo.elapsed_ms, 600000);
    e.ok('timerPause', {}); // idempotente
    e.ok('timerResume', {}); e.state.now += 5 * 60000;
    assert.strictEqual(e.ok('timerGet').attivo.elapsed_ms, 900000);
  });
  test('«riapertura» (nuovo ambiente sullo stesso foglio) ricostruisce il tempo', () => {
    e.run('__cache = {}; __ss = null;'); // il server non ha stato tra una chiamata e l'altra
    e.state.now += 60000;
    assert.strictEqual(e.ok('bootstrap').timer.attivo.elapsed_ms, 960000);
  });
  let prop;
  test('stop → proposta di attività precompilata (16 min, orari di Roma)', () => {
    const r = e.ok('timerStop', {}); prop = r.proposta;
    assert.strictEqual(prop.durata_min, 16); assert.strictEqual(prop.ora_inizio, '10:00'); assert.strictEqual(prop.data, '2026-10-14');
    assert.strictEqual(e.ok('timerGet').attivo, null);
    assert.strictEqual(e.ok('timerGet').in_attesa.proposta.timer_id, prop.timer_id, 'recuperabile dopo chiusura accidentale');
  });
  test('registrazione come attività (origine timer), mai due volte dallo stesso timer', () => {
    const a = e.ok('save', { table: 'Attivita', record: { data: prop.data, ora_inizio: prop.ora_inizio, ora_fine: prop.ora_fine, durata_min: prop.durata_min, cliente_id: cli.id, servizio_id: srv.id, timer_id: prop.timer_id } });
    assert.strictEqual(a.origine, 'timer'); assert.strictEqual(a.durata_min, 16); assert.strictEqual(a.durata_fatt_min, 30);
    const dup = lastErr(e, 'save', { table: 'Attivita', record: { data: prop.data, durata_min: 16, timer_id: prop.timer_id } });
    assert.strictEqual(dup.code, 'DUPLICATO');
    assert.strictEqual(e.ok('list', { table: 'Attivita' }).rows.length, 1);
    assert.strictEqual(e.ok('timerGet').in_attesa, null);
  });
  test('countdown: solo multipli di 15; scarto del timer', () => {
    assert.strictEqual(lastErr(e, 'timerStart', { tipo: 'countdown', durata_target_min: 20 }).code, 'VALIDAZIONE');
    const c = e.ok('timerStart', { tipo: 'countdown', durata_target_min: 45, cliente_id: cli.id }).attivo;
    assert.strictEqual(c.durata_target_min, 45);
    e.state.now += 46 * 60000;
    assert.ok(e.ok('timerGet').attivo.elapsed_ms > 45 * 60000);
    e.ok('timerDiscard', {}); assert.strictEqual(e.ok('timerGet').attivo, null);
  });
  test('timer non concluso non registrabile', () => {
    const s = e.ok('timerStart', { tipo: 'cronometro' }).attivo;
    assert.strictEqual(lastErr(e, 'save', { table: 'Attivita', record: { data: '2026-10-14', durata_min: 5, timer_id: s.id } }).code, 'VINCOLO');
    assert.strictEqual(e.run(`readTable_('Attivita').length`), 1, 'nessuna attività orfana');
  });
}

// ------------------------------------------------------------------------------------
section('Importazione CSV');
{
  const e = fresh();
  const csvSog = 'nome;tipo;email;ruoli;committente_predefinito\r\nMario Rossi;persona;mario@x.it;cliente;Silvio\r\nSilvio;persona;;committente;\r\nVOS Srl;azienda;;cliente;Silvio\r\n;persona;;;\r\nMario Rossi;persona;;;\r\nBad;pianeta;;;\r\n';
  test('anteprima non scrive nulla; segnala valide, duplicate nel file ed errori', () => {
    const p = e.ok('importPreview', { table: 'Soggetti', csv: csvSog, filename: 'soggetti.csv' });
    assert.deepStrictEqual([p.conteggi.nuove, p.conteggi.duplicate, p.conteggi.errori], [3, 1, 2]);
    assert.strictEqual(e.run(`readTable_('Soggetti').length`), 0); assert.strictEqual(e.run(`readTable_('ImportLog').length`), 0);
    assert.ok(p.righe.some(r => r.stato === 'errore' && /obbligatorio|ammesso/.test(r.messaggio)));
  });
  test('conferma: inserisce solo le valide; committente predefinito risolto anche da riga successiva', () => {
    const r = e.ok('importCommit', { table: 'Soggetti', csv: csvSog, filename: 'soggetti.csv' });
    assert.strictEqual(r.inserite, 3);
    const rows = e.ok('list', { table: 'Soggetti' }).rows;
    const silvio = rows.find(x => x.nome === 'Silvio'), mario = rows.find(x => x.nome === 'Mario Rossi');
    assert.strictEqual(mario.committente_predefinito_id, silvio.id);
    const log = e.run(`readTable_('ImportLog')`); assert.strictEqual(log.length, 1); assert.strictEqual(log[0].inserite, 3); assert.strictEqual(log[0].file, 'soggetti.csv');
  });
  test('reimport dello stesso file: tutto duplicato, nulla di nuovo, niente sovrascritture', () => {
    const r = e.ok('importCommit', { table: 'Soggetti', csv: csvSog, filename: 'soggetti.csv' });
    assert.strictEqual(r.inserite, 0); assert.strictEqual(r.conteggi.duplicate, 4); assert.strictEqual(e.run(`readTable_('Soggetti').length`), 3);
  });
  test('intestazioni mancanti → errore chiaro', () => {
    assert.strictEqual(lastErr(e, 'importPreview', { table: 'Soggetti', csv: 'cognome;x\r\nA;B' }).code, 'INTESTAZIONI');
  });
  test('modalità «solo se tutto valido» annulla l\'importazione', () => {
    const r = e.ok('importCommit', { table: 'Soggetti', csv: 'nome\r\nNuovo Uno\r\nNuovo Due;;;\r\n', filename: 'a.csv', strict: true });
    assert.strictEqual(r.inserite, 2, 'senza errori procede');
    const r2 = e.ok('importCommit', { table: 'Soggetti', csv: 'nome;tipo\r\nTre;persona\r\nQuattro;mostro\r\n', filename: 'b.csv', strict: true });
    assert.strictEqual(r2.esito, 'annullata'); assert.strictEqual(e.run(`readTable_('Soggetti').length`), 5);
  });
  test('servizi con tariffe', () => {
    const r = e.ok('importCommit', { table: 'Servizi', csv: 'nome;codice;modalita_prezzo;tariffa;categoria;trattamento_fiscale\r\nConsulenza;C1;oraria;50,5;consulenza;' + FORF + '\r\nGiornata;C2;giornaliera;200;consulenza;' + NOFAT + '\r\nRotto;C3;boh;1;x;' + FORF + '\r\nSenza regime;C4;oraria;10;x;\r\nCodice doppio;c1;oraria;10;x;' + FORF + '\r\n', filename: 's.csv' });
    assert.strictEqual(r.inserite, 3, 'senza trattamento: predefinito'); assert.strictEqual(r.conteggi.errori, 2);
    const s = e.ok('list', { table: 'Servizi' }).rows.find(x => x.nome === 'Consulenza'); assert.strictEqual(s.tariffa, 50.5); assert.strictEqual(s.arrotondamento_min, 15);
  });
  test('attività: riferimenti per nome, calcolo compenso, righe non valide, duplicate', () => {
    const csv = 'data;ora_inizio;ora_fine;cliente;committente;servizio;descrizione\r\n' +
      '13/10/2026;09:00;09:40;Mario Rossi;;Consulenza;Call 1\r\n' +
      '13/10/2026;11:00;12:00;Mario Rossi;Silvio;Consulenza;Call 2\r\n' +
      '32/13/2026;09:00;09:40;Mario Rossi;;Consulenza;Data errata\r\n' +
      '14/10/2026;09:00;09:40;Sconosciuto;;Consulenza;Cliente ignoto\r\n' +
      '13/10/2026;09:00;09:40;Mario Rossi;;Consulenza;Call 1\r\n';
    const p = e.ok('importPreview', { table: 'Attivita', csv, filename: 'att.csv' });
    assert.deepStrictEqual([p.conteggi.nuove, p.conteggi.duplicate, p.conteggi.errori], [2, 1, 2]);
    assert.strictEqual(e.run(`readTable_('Attivita').length`), 0);
    const r = e.ok('importCommit', { table: 'Attivita', csv, filename: 'att.csv' });
    assert.strictEqual(r.inserite, 2);
    const att = e.ok('list', { table: 'Attivita' }).rows;
    const c1 = att.find(a => a.descrizione === 'Call 1'); assert.strictEqual(c1.origine, 'importazione'); assert.strictEqual(c1.durata_fatt_min, 45); near(c1.importo_compenso, 37.88);
    const c2 = att.find(a => a.descrizione === 'Call 2'); assert.strictEqual(c2.committente_uguale, 'no');
    assert.strictEqual(e.ok('list', { table: 'Compensi' }).rows.length, 2);
    // re-import: tutto duplicato
    const again = e.ok('importCommit', { table: 'Attivita', csv, filename: 'att.csv' });
    assert.strictEqual(again.inserite, 0);
  });
  test('pagamenti per attività_id; spese con committente per nome', () => {
    const a = e.ok('list', { table: 'Attivita' }).rows.find(x => x.descrizione === 'Call 2');
    const csv = `attivita_id;data;importo;metodo;note\r\n${a.id};15/10/2026;30;bonifico;acconto\r\nATT-NOPE;15/10/2026;30;bonifico;x\r\n${a.id};15/10/2026;30;assegno;x\r\n`;
    const r = e.ok('importCommit', { table: 'Pagamenti', csv, filename: 'p.csv' });
    assert.strictEqual(r.inserite, 1); assert.strictEqual(r.conteggi.errori, 2);
    const r2 = e.ok('importCommit', { table: 'Spese', csv: 'data;descrizione;importo_addebitato;costo_effettivo;committente;e_trasferta\r\n13/10/2026;Treno;95;12,40;Silvio;si\r\n', filename: 'sp.csv' });
    assert.strictEqual(r2.inserite, 1);
    const sp = e.ok('list', { table: 'Spese' }).rows[0]; assert.strictEqual(sp.costo_effettivo, 12.4); assert.strictEqual(sp.importo_addebitato, 95);
  });
  test('template scaricabile per ogni tabella importabile, con/senza esempio', () => {
    ['Soggetti', 'Servizi', 'Attivita', 'Pagamenti', 'Spese'].forEach(t => {
      const a = e.ok('importTemplate', { table: t }), b = e.ok('importTemplate', { table: t, esempio: true });
      assert.ok(a.csv.split('\r\n').length === 2 && b.csv.split('\r\n').length === 3, t);
      e.ok('importPreview', { table: t, csv: b.csv, filename: 'tpl.csv' }); // il template è sempre leggibile
    });
    assert.ok(e.ok('importSpecs').length === 5);
  });
}

// ------------------------------------------------------------------------------------
section('Esportazione e backup');
{
  const e = fresh();
  const cli = mk.sog(e, 'Cliente "Speciale"; Srl'), srv = mk.srv(e, 'Consulenza', 'oraria', 50);
  const a = saveAtt(e, { data: '2026-10-13', durata_min: 40, cliente_id: cli.id, servizio_id: srv.id, descrizione: '=SOMMA(1;1)' });
  const comp = e.ok('list', { table: 'Compensi' }).rows[0];
  e.ok('save', { table: 'Pagamenti', record: { compenso_id: comp.id, importo: 10, metodo: 'contanti', data: '2026-10-14' } });
  e.ok('save', { table: 'Spese', record: { data: '2026-10-13', descrizione: 'Treno', importo_addebitato: 95, costo_effettivo: 12, attivita_id: a.id } });
  test('export CSV per tabella: intestazioni stabili, righe, escape, no formula injection', () => {
    const x = e.ok('exportCsv', { table: 'Attivita' });
    assert.ok(x.filename.startsWith('attivita_') && x.filename.endsWith('.csv')); assert.strictEqual(x.righe, 1);
    assert.ok(x.csv.startsWith('﻿id;data;'));
    assert.ok(x.csv.includes("'=SOMMA(1;1)"));
    const s = e.ok('exportCsv', { table: 'Soggetti' }); assert.ok(s.csv.includes('"Cliente ""Speciale""; Srl"'));
  });
  let json;
  test('backup JSON completo con versione schema e conteggi', () => {
    json = e.ok('exportJson');
    const b = JSON.parse(json.text);
    assert.strictEqual(b.schema_version, 1); assert.strictEqual(b.app, 'freelance-tracker');
    assert.deepStrictEqual([b.conteggi.Soggetti, b.conteggi.Attivita, b.conteggi.Compensi, b.conteggi.Pagamenti, b.conteggi.Spese], [1, 1, 1, 1, 1]);
  });
  test('backup su Drive nella cartella del database', () => {
    const r = e.ok('backupToDrive'); assert.ok(r.url && r.filename.endsWith('.json')); assert.strictEqual(e.state.files.length, 1);
  });
  test('esportazione CSV su Drive come alternativa al download', () => {
    const r = e.ok('exportCsvDrive', { table: 'Soggetti' });
    assert.ok(r.filename.endsWith('.csv') && r.righe === 1); assert.ok(e.state.files.some((f) => f.n === r.filename && f.t.startsWith('\uFEFFid;nome')));
  });
  test('ripristino su database nuovo: anteprima, conferma, riferimenti integri, report identico', () => {
    const f = fresh();
    const p = f.ok('jsonPreview', { text: json.text, filename: 'b.json' });
    assert.strictEqual(p.n_errori, 0); assert.strictEqual(p.nuovi.Attivita, 1); assert.strictEqual(f.run(`readTable_('Attivita').length`), 0);
    const r = f.ok('jsonCommit', { text: json.text, filename: 'b.json' });
    assert.strictEqual(r.esito, 'completata'); assert.strictEqual(r.inserite, 6);
    const t1 = e.ok('report', { filters: { periodo: 'tutto' } }).totali, t2 = f.ok('report', { filters: { periodo: 'tutto' } }).totali;
    assert.deepStrictEqual(t2, t1);
    const again = f.ok('jsonCommit', { text: json.text }); assert.strictEqual(again.inserite, 0); assert.strictEqual(again.duplicati.Attivita, 1);
  });
  test('backup con riferimenti rotti o file non valido: nulla viene scritto', () => {
    const f = fresh();
    const bad = JSON.parse(json.text); bad.tabelle.Pagamenti[0].compenso_id = 'CMP-NOPE';
    const r = f.ok('jsonCommit', { text: JSON.stringify(bad) });
    assert.strictEqual(r.esito, 'annullata'); assert.ok(r.n_errori >= 1); assert.strictEqual(f.run(`readTable_('Soggetti').length`), 0);
    assert.strictEqual(lastErr(f, 'jsonPreview', { text: 'non json' }).code, 'FILE');
    assert.strictEqual(lastErr(f, 'jsonPreview', { text: '{"app":"altro"}' }).code, 'FILE');
    const fut = JSON.parse(json.text); fut.schema_version = 99;
    assert.strictEqual(lastErr(f, 'jsonPreview', { text: JSON.stringify(fut) }).code, 'FILE');
  });
}

// ------------------------------------------------------------------------------------
section('Pianificatore: database, voci, categorie');
const planRows = (env, t) => JSON.parse(JSON.stringify(env.run(`readTable_('${t}')`)));
{
  const g = fresh();
  test('database: fogli del pianificatore e impostazioni predefinite (ritardo 1 mese, categoria «proventi piscina»)', () => {
    const names = g.spreadsheet().sheets.map((s) => s.name);
    ['PianoIntroiti', 'PianoSpese'].forEach((n) => assert.ok(names.includes(n), 'manca ' + n));
    const st = g.ok('bootstrap').settings;
    assert.strictEqual(st.piano_ritardo_incasso_mesi, '1'); assert.strictEqual(st.piano_categorie_entrate, 'proventi piscina'); assert.strictEqual(st.piano_categorie_spese, '');
    const cats = g.ok('planIntroiti', {}).categorie_disponibili;
    assert.ok(cats.includes('proventi piscina') && cats.includes('consulenza'), 'categorie dai compensi + quella nuova');
  });
  test('aggiornamento di un database già in uso: i fogli nuovi si aggiungono da soli, i dati restano', () => {
    const f = fresh(); mk.sog(f, 'Tizio');
    const ss = f.spreadsheet(); ss.sheets = ss.sheets.filter((s) => !['PianoIntroiti', 'PianoSpese'].includes(s.name));
    const b = f.ok('bootstrap');
    assert.strictEqual(b.initialized, false);
    assert.ok(b.problems.some((p) => p.includes('PianoIntroiti')));
    assert.ok(!b.problems.some((p) => p.includes('«Impostazioni»')), 'percorso di aggiornamento automatico (non la schermata manuale)');
    f.ok('setup');
    assert.strictEqual(f.ok('bootstrap').initialized, true); assert.strictEqual(planRows(f, 'Soggetti').length, 1);
    const again = f.ok('setup'); assert.strictEqual(again.ok, true);
  });
  test('voce di introito: data e importo normalizzati, categoria con la grafia esistente, descrizione dalla categoria', () => {
    const r = g.ok('planSave', { table: 'PianoIntroiti', record: { data: '05/11/2026', importo: '300,5', categoria: 'PROVENTI PISCINA' } });
    assert.strictEqual(r.creati, 1); assert.strictEqual(r.record.data, '2026-11-05'); near(r.record.importo, 300.5);
    assert.strictEqual(r.record.categoria, 'proventi piscina'); assert.strictEqual(r.record.descrizione, 'proventi piscina');
    assert.ok(r.record.id.startsWith('PIN-'));
    assert.strictEqual(g.ok('get', { table: 'PianoIntroiti', id: r.record.id }).record.importo, 300.5);
  });
  test('validazione lato server: importo > 0, data reale, descrizione o categoria, tabella consentita', () => {
    const bad = (rec, tab) => lastErr(g, 'planSave', { table: tab || 'PianoIntroiti', record: rec });
    assert.strictEqual(bad({ data: '2026-11-05', importo: 0, categoria: 'x' }).code, 'VALIDAZIONE');
    assert.strictEqual(bad({ data: '2026-11-05', importo: -5, categoria: 'x' }).code, 'VALIDAZIONE');
    assert.strictEqual(bad({ data: '31/02/2026', importo: 5, categoria: 'x' }).code, 'VALIDAZIONE');
    assert.strictEqual(bad({ data: '2026-11-05', importo: 5 }, 'PianoSpese').code, 'VALIDAZIONE', 'né descrizione né categoria');
    assert.strictEqual(bad({ data: '2026-11-05', importo: 5, categoria: 'x' }, 'Compensi').code, 'TABELLA');
    assert.strictEqual(lastErr(g, 'planSave', { table: 'PianoSpese', record: { id: 'PSP-NOPE', data: '2026-11-05', importo: 5, descrizione: 'x' } }).code, 'NON_TROVATO');
  });
  test('modifica con controllo di conflitto e eliminazione singola', () => {
    const r = g.ok('planSave', { table: 'PianoSpese', record: { data: '2026-11-10', importo: 40, descrizione: 'Cena' } }).record;
    const up = g.ok('planSave', { table: 'PianoSpese', record: Object.assign({}, r, { importo: 45 }) });
    assert.strictEqual(up.creati, 0); near(up.record.importo, 45);
    assert.strictEqual(lastErr(g, 'planSave', { table: 'PianoSpese', record: Object.assign({}, r, { importo: 50, aggiornato_il: '2000-01-01T00:00:00.000Z' }) }).code, 'CONFLITTO');
    g.ok('remove', { table: 'PianoSpese', id: r.id }); assert.strictEqual(planRows(g, 'PianoSpese').length, 0);
  });
  test('ripetizione mensile: stesso giorno, ultimo giorno dei mesi corti; ignorata in modifica', () => {
    const r = g.ok('planSave', { table: 'PianoSpese', record: { data: '2026-01-31', importo: 10, descrizione: 'Abbonamento', categoria: 'abbonamenti' }, ripeti: 4 });
    assert.strictEqual(r.creati, 4);
    assert.deepStrictEqual(planRows(g, 'PianoSpese').map((x) => x.data).sort(), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    const mod = g.ok('planSave', { table: 'PianoSpese', record: Object.assign({}, r.record, { importo: 12 }), ripeti: 5 });
    assert.strictEqual(mod.creati, 0); assert.strictEqual(planRows(g, 'PianoSpese').length, 4);
    assert.strictEqual(g.run(`dateAddMonths_('2024-01-31', 1)`), '2024-02-29', 'anno bisestile');
    assert.strictEqual(g.run(`ymAdd_('2026-11', 2)`), '2027-01'); assert.strictEqual(g.run(`ymAdd_('2026-01', -1)`), '2025-12');
  });
  test('ripetizione: tutto o niente, massimo 36 mesi', () => {
    const n = planRows(g, 'PianoIntroiti').length;
    assert.strictEqual(lastErr(g, 'planSave', { table: 'PianoIntroiti', record: { data: '2026-05-01', importo: 0, categoria: 'x' }, ripeti: 3 }).code, 'VALIDAZIONE');
    assert.strictEqual(planRows(g, 'PianoIntroiti').length, n, 'nulla scritto');
    assert.strictEqual(lastErr(g, 'planSave', { table: 'PianoIntroiti', record: { data: '2026-05-01', importo: 5, categoria: 'x' }, ripeti: 37 }).code, 'VALIDAZIONE');
    assert.strictEqual(g.ok('planSave', { table: 'PianoIntroiti', record: { data: '2026-05-01', importo: 5, categoria: 'proventi piscina' }, ripeti: 36 }).creati, 36);
  });
  test('categorie: creazione al volo senza doppioni, nomi non validi respinti, rimozione solo se inutilizzata', () => {
    const add = (tipo, nome) => g.ok('planCategoriaAdd', { tipo, nome });
    assert.deepStrictEqual([add('spesa', 'Formazione').creata, add('spesa', 'formazione').nome, add('spesa', 'ENERGIA').nome], [true, 'Formazione', 'energia']);
    assert.strictEqual(add('spesa', 'ENERGIA').creata, false, 'esiste già tra i costi');
    assert.strictEqual(add('entrata', 'CONSULENZA').nome, 'consulenza');
    ['a,b', 'a;b', '', 'x'.repeat(61)].forEach((n) => assert.strictEqual(lastErr(g, 'planCategoriaAdd', { tipo: 'spesa', nome: n }).code, 'VALIDAZIONE'));
    assert.strictEqual(lastErr(g, 'planCategoriaAdd', { tipo: 'altro', nome: 'x' }).code, 'VALIDAZIONE');
    const c = g.ok('planCategorie');
    assert.ok(c.spese.base.some((x) => x.nome === 'energia') && c.spese.extra.some((x) => x.nome === 'Formazione'));
    assert.ok(c.entrate.base.some((x) => x.nome === 'consulenza') && c.entrate.extra.some((x) => x.nome === 'proventi piscina'));
    assert.strictEqual(lastErr(g, 'planCategoriaRemove', { tipo: 'spesa', nome: 'energia' }).code, 'VINCOLO', 'categoria dei costi: non si rimuove da qui');
    g.ok('planSave', { table: 'PianoSpese', record: { data: '2026-06-01', importo: 5, descrizione: 'Corso', categoria: 'Formazione' } });
    assert.strictEqual(lastErr(g, 'planCategoriaRemove', { tipo: 'spesa', nome: 'Formazione' }).code, 'VINCOLO', 'in uso');
    assert.strictEqual(lastErr(g, 'planCategoriaRemove', { tipo: 'spesa', nome: 'abbonamenti' }).code, 'VINCOLO', 'creata dalla ripetizione e usata da 4 voci');
    add('spesa', 'Temporanea');
    g.ok('planCategoriaRemove', { tipo: 'spesa', nome: 'temporanea' });
    assert.ok(!g.ok('planCategorie').spese.extra.some((x) => x.nome === 'Temporanea'), 'categoria inutilizzata rimossa');
  });
  test('una voce con categoria nuova la crea nell\'elenco (anche in modifica in blocco)', () => {
    g.ok('planSave', { table: 'PianoIntroiti', record: { data: '2026-06-01', importo: 5, descrizione: 'Mancia', categoria: 'extra occasionali' } });
    assert.ok(g.ok('planIntroiti', {}).categorie_disponibili.includes('extra occasionali'));
  });
}

section('Pianificatore: stima degli incassi dai compensi');
// Scenario a numeri verificabili a mano. Data simulata: 14/10/2026 → mese corrente 2026-10, successivo 2026-11, ritardo 1 mese.
const E = fresh();
{
  const cli = mk.sog(E, 'Cliente A');
  const cons = mk.srv(E, 'Consulenza', 'oraria', 50, { categoria: 'consulenza' });
  const rip = mk.srv(E, 'Ripetizioni', 'oraria', 25, { categoria: 'ripetizioni', trattamento_fiscale: NOFAT });
  const A = (data, min, srv) => saveAtt(E, { data, durata_min: min, cliente_id: cli.id, servizio_id: srv.id });
  A('2026-09-10', 60, cons);          // 50  maturato, non incassato → stima ott (settembre + 1)
  A('2026-08-20', 120, cons);         // 100 maturato, non incassato → arretrato (stima set, già passato) → messo in ott
  A('2026-10-05', 60, cons);          // 50  → stima nov
  const a4 = A('2026-10-10', 120, rip); // 50, incassati 20 il 12/10 → nov: solo il residuo 30
  A('2026-10-20', 60, cons);          // 50  PREVISTO (data futura) → stima nov
  A('2026-12-15', 120, cons);         // 100 PREVISTO → stima gen 2027
  const c4 = E.ok('list', { table: 'Compensi' }).rows.find((c) => c.attivita_id === a4.id);
  E.ok('save', { table: 'Pagamenti', record: { compenso_id: c4.id, importo: 20, metodo: 'bonifico', data: '2026-10-12' } });
  E.ok('planSave', { table: 'PianoIntroiti', record: { data: '2026-11-05', importo: 300, categoria: 'proventi piscina' }, ripeti: 3 }); // nov, dic, gen 2027
  [['2026-10-01', 450, 'affitto', 'Affitto studio'], ['2026-10-12', 80, 'energia', 'Bolletta'], ['2026-11-01', 90, 'Energia', 'Bolletta nov'], ['2025-12-05', 70, 'energia', 'Bolletta dic 2025']]
    .forEach(([data, importo, categoria, descrizione]) => E.ok('planSave', { table: 'PianoSpese', record: { data, importo, categoria, descrizione } }));

  test('mese corrente: incassato 20 (pagamento reale) + stima 150 (50 di settembre + 100 arretrato)', () => {
    const o = E.ok('planIntroiti', {});
    assert.strictEqual(o.mese, '2026-10'); assert.strictEqual(o.mese_corrente, '2026-10'); assert.strictEqual(o.mese_successivo, '2026-11');
    near(o.totali.ricevuto, 20); near(o.totali.stimato, 150); near(o.totali.manuale, 0); near(o.totali.totale, 170);
    const cat = (n) => o.categorie.find((c) => c.nome === n);
    near(cat('consulenza').stimato, 150); near(cat('ripetizioni').ricevuto, 20);
    assert.strictEqual(o.arretrati.n, 1); near(o.arretrati.importo, 100);
    assert.ok(o.stime.some((s) => s.arretrato && Math.abs(s.importo - 100) < 0.005));
  });
  test('mese successivo: compensi di ottobre (maturati 80, di cui il residuo 30 di un incasso parziale, + previsto 50) = 130', () => {
    const o = E.ok('planIntroiti', {});
    near(o.prossimo.totale, 130); near(o.prossimo.maturati, 80); near(o.prossimo.previsti, 50); assert.strictEqual(o.prossimo.n, 3); near(o.prossimo.manuali, 300);
    const n = E.ok('planIntroiti', { mese: '2026-11' });
    near(n.totali.stimato, 130); near(n.totali.manuale, 300); near(n.totali.totale, 430); near(n.totali.ricevuto, 0);
    assert.deepStrictEqual(n.stime.map((s) => s.importo).sort((a, b) => a - b), [30, 50, 50]);
    const parz = n.stime.find((s) => s.importo === 30); near(parz.totale, 50, 'residuo di un compenso da 50');
    assert.strictEqual(n.stime.filter((s) => s.previsto).length, 1); assert.strictEqual(n.voci.length, 1); assert.strictEqual(n.voci[0].categoria, 'proventi piscina');
  });
  test('categorie dei compensi dal servizio; mesi passati senza stime; mese non valido → mese corrente', () => {
    const past = E.ok('planIntroiti', { mese: '2026-09' }); near(past.totali.totale, 0); assert.strictEqual(past.stime.length, 0);
    assert.strictEqual(E.ok('planIntroiti', { mese: 'boh' }).mese, '2026-10');
    const jan = E.ok('planIntroiti', { mese: '2027-01' }); near(jan.totali.stimato, 100, 'previsto di dicembre → gennaio'); near(jan.totali.manuale, 300);
  });
  test('compenso incassato per intero non viene stimato; «previsto» e «maturato» sono distinti', () => {
    const f = fresh(); const c = mk.sog(f, 'C'); const s = mk.srv(f, 'S', 'fisso', 100, { categoria: 'consulenza' });
    const a = saveAtt(f, { data: '2026-10-05', durata_min: 30, cliente_id: c.id, servizio_id: s.id });
    near(f.ok('planIntroiti', { mese: '2026-11' }).totali.stimato, 100);
    const cmp = f.ok('list', { table: 'Compensi' }).rows[0];
    f.ok('save', { table: 'Pagamenti', record: { compenso_id: cmp.id, importo: 100, metodo: 'bonifico', data: '2026-10-13' } });
    near(f.ok('planIntroiti', { mese: '2026-11' }).totali.stimato, 0, 'pagato: niente stima');
    near(f.ok('planIntroiti', { mese: '2026-10' }).totali.ricevuto, 100);
  });
  test('ritardo configurabile: 0 mesi (stesso mese), 2 mesi; valori non validi respinti', () => {
    ['x', -1, 1.5, 13, ''].forEach((v) => assert.strictEqual(lastErr(E, 'planSettings', { ritardo_mesi: v }).code, 'VALIDAZIONE', String(v)));
    E.ok('planSettings', { ritardo_mesi: 0 });
    let o = E.ok('planIntroiti', {});
    assert.strictEqual(o.parametri.ritardo_mesi, 0); near(o.totali.stimato, 280, '50+100 arretrati + 50 + 30 + 50 previsto');
    near(o.prossimo.totale, 0);
    E.ok('planSettings', { ritardo_mesi: 2 });
    o = E.ok('planIntroiti', {});
    near(o.totali.stimato, 100, 'solo il compenso di agosto (agosto + 2 = ottobre, non più in ritardo)'); assert.strictEqual(o.arretrati.n, 0, 'con 2 mesi nessun compenso è oltre il termine');
    near(E.ok('planIntroiti', { mese: '2026-11' }).totali.stimato, 50); near(E.ok('planIntroiti', { mese: '2026-12' }).totali.stimato, 130);
    E.ok('planSettings', { ritardo_mesi: 1 });
    near(E.ok('planIntroiti', {}).prossimo.totale, 130, 'ripristinato');
  });
  test('ritenuta d\'acconto: la stima resta al lordo, la ritenuta è indicata a parte', () => {
    const h = fresh(); const c = mk.sog(h, 'C');
    const sr = mk.srv(h, 'Consulenza R', 'oraria', 50, { categoria: 'consulenza', trattamento_fiscale: RIT });
    saveAtt(h, { data: '2026-10-05', durata_min: 120, cliente_id: c.id, servizio_id: sr.id });
    const n = h.ok('planIntroiti', {}).prossimo;
    near(n.totale, 100); near(n.ritenuta, 20);
  });
  test('compenso senza servizio: categoria «Senza categoria»; storico: giorni medi tra maturazione e incasso', () => {
    const h = fresh(); const c = mk.sog(h, 'C'); const s = mk.srv(h, 'S', 'fisso', 50, { categoria: 'consulenza' });
    h.ok('save', { table: 'Compensi', record: { descrizione: 'Compenso a mano', data_maturazione: '2026-10-02', importo_lordo: 70, stato_compenso: 'maturato' } });
    const cat = h.ok('planIntroiti', { mese: '2026-11' }).categorie.find((x) => x.vuota);
    assert.ok(cat && cat.nome === 'Senza categoria'); near(cat.stimato, 70);
    assert.strictEqual(h.ok('planIntroiti', {}).parametri.storico.n, 0);
    const pay = (data, incasso) => { const a = saveAtt(h, { data, durata_min: 30, cliente_id: c.id, servizio_id: s.id }); const cm = h.ok('list', { table: 'Compensi' }).rows.find((x) => x.attivita_id === a.id); h.ok('save', { table: 'Pagamenti', record: { compenso_id: cm.id, importo: 50, metodo: 'bonifico', data: incasso } }); };
    pay('2026-09-01', '2026-09-21'); pay('2026-08-10', '2026-09-09');
    const st = h.ok('planIntroiti', {}).parametri.storico; assert.strictEqual(st.n, 2); assert.strictEqual(st.giorni, 25, '(20 + 30) / 2');
  });
  test('anticipo non assegnato = incasso già avvenuto alla sua data; assegnandolo il mese non cambia e la stima scende', () => {
    const h = fresh(); const c = mk.sog(h, 'C'); const s = mk.srv(h, 'S', 'fisso', 100, { categoria: 'consulenza' });
    saveAtt(h, { data: '2026-10-05', durata_min: 30, cliente_id: c.id, servizio_id: s.id });
    const an = h.ok('save', { table: 'Anticipi', record: { committente_id: c.id, data: '2026-10-02', importo: 250, metodo: 'bonifico' } });
    let o = h.ok('planIntroiti', {});
    near(o.totali.ricevuto, 250); assert.strictEqual(o.categorie.find((x) => x.nome === 'Anticipi da assegnare').ricevuto, 250);
    near(h.ok('planIntroiti', { mese: '2026-11' }).totali.stimato, 100);
    h.ok('anticipoAlloca', { anticipo_id: an.id });
    o = h.ok('planIntroiti', {});
    near(o.totali.ricevuto, 250, 'stesso totale: 100 sul compenso (data dell\'anticipo) + 150 ancora da assegnare');
    near(o.categorie.find((x) => x.nome === 'consulenza').ricevuto, 100); near(o.categorie.find((x) => x.nome === 'Anticipi da assegnare').ricevuto, 150);
    near(h.ok('planIntroiti', { mese: '2026-11' }).totali.stimato, 0, 'compenso coperto: niente più da stimare');
  });
}

section('Pianificatore: spese e report');
{
  test('scheda spese: totali del mese, ripartizione per categoria, mese precedente', () => {
    const s = E.ok('planSpese', {});
    near(s.totali.totale, 530); near(s.totali.reali, 530); near(s.totali.pianificate, 0); near(s.totali.precedente, 0); assert.strictEqual(s.totali.n, 2);
    assert.deepStrictEqual(s.categorie.map((c) => [c.nome, c.totale, c.perc]), [['affitto', 450, 84.9], ['energia', 80, 15.1]]);
    const n = E.ok('planSpese', { mese: '2026-11' });
    near(n.totali.totale, 90); near(n.totali.pianificate, 90); near(n.totali.reali, 0); near(n.totali.precedente, 530);
    assert.strictEqual(n.voci[0].categoria, 'energia', '«Energia» salvata con la grafia dei costi');
    assert.ok(s.categorie_disponibili.includes('energia') && s.categorie_disponibili.includes('affitto'));
  });
  const R = E.ok('planReport', {});
  const m = (k) => R.serie.find((r) => r.k === k);
  test('report: serie mensile dell\'anno con parte reale e stimata/pianificata', () => {
    assert.strictEqual(R.da, '2026-01'); assert.strictEqual(R.a, '2026-12'); assert.strictEqual(R.serie.length, 12);
    near(m('2026-10').introiti_reali, 20); near(m('2026-10').introiti_previsti, 150); near(m('2026-10').spese_reali, 530); near(m('2026-10').spese_previste, 0);
    near(m('2026-11').introiti_reali, 0); near(m('2026-11').introiti_previsti, 430); near(m('2026-11').spese_previste, 90); near(m('2026-11').spese_reali, 0);
    assert.deepStrictEqual([m('2026-10').corrente, m('2026-10').futuro, m('2026-11').futuro, m('2026-09').futuro], [true, false, true, false]);
    near(m('2026-01').introiti, 0); near(m('2026-01').spese, 0);
  });
  test('report: saldi mensili e saldo progressivo', () => {
    near(m('2026-10').saldo, -360); near(m('2026-10').progressivo, -360);
    near(m('2026-11').saldo, 340); near(m('2026-11').progressivo, -20);
    near(m('2026-12').saldo, 300); near(m('2026-12').progressivo, 280);
    near(m('2026-05').progressivo, 0, 'prima dei movimenti il progressivo è zero');
  });
  test('report: totali, risparmio, media, mese migliore/peggiore (i mesi vuoti non contano)', () => {
    const t = R.totali;
    near(t.introiti, 900); near(t.spese, 620); near(t.saldo, 280); near(t.introiti_previsti, 880); near(t.spese_previste, 90);
    near(t.risparmio_pct, 31.1); near(t.media_spese, 51.67);
    assert.deepStrictEqual([t.mese_migliore.k, t.mese_peggiore.k], ['2026-11', '2026-10']);
    near(R.stima_mese_successivo.importo, 130); assert.strictEqual(R.stima_mese_successivo.mese, '2026-11'); near(R.arretrati, 100);
    assert.strictEqual(R.ritardo_mesi, 1);
  });
  test('report: intervalli personalizzati e validazione', () => {
    const p = E.ok('planReport', { da: '2026-09', a: '2026-11' });
    assert.strictEqual(p.serie.length, 3); near(p.serie[0].progressivo, 0); near(p.serie[2].progressivo, -20, 'il progressivo riparte dal primo mese mostrato');
    assert.strictEqual(E.ok('planReport', { da: 'xx', a: 'yy' }).serie.length, 12, 'valori non validi → anno corrente');
    assert.strictEqual(lastErr(E, 'planReport', { da: '2026-12', a: '2026-01' }).code, 'VALIDAZIONE');
    assert.strictEqual(lastErr(E, 'planReport', { da: '2020-01', a: '2026-12' }).code, 'VALIDAZIONE', 'oltre 36 mesi');
    assert.strictEqual(E.ok('planReport', { da: '2025-01', a: '2025-12' }).serie.length, 12);
    near(E.ok('planReport', { da: '2025-12', a: '2025-12' }).totali.spese, 70);
  });
  test('report: spese per categoria nei quattro periodi (mese corrente, precedente, anno corrente, anno precedente)', () => {
    const c = R.categorie.spese;
    assert.deepStrictEqual(c.periodi, { mese_corrente: '2026-10', mese_precedente: '2026-09', anno_corrente: '2026', anno_precedente: '2025' });
    const r = (n) => c.righe.find((x) => x.nome === n);
    assert.deepStrictEqual([r('affitto').mese_corrente, r('affitto').mese_precedente, r('affitto').anno_corrente, r('affitto').anno_precedente], [450, 0, 450, 0]);
    assert.deepStrictEqual([r('energia').mese_corrente, r('energia').mese_precedente, r('energia').anno_corrente, r('energia').anno_precedente], [80, 0, 170, 70]);
    assert.deepStrictEqual(c.totali, { mese_corrente: 530, mese_precedente: 0, anno_corrente: 620, anno_precedente: 70 });
    assert.strictEqual(c.righe[0].nome, 'affitto', 'ordinate per importo dell\'anno corrente');
  });
  test('report: introiti per categoria, coerenti con i totali dell\'anno; «solo fino a oggi» esclude voci future e stime', () => {
    const ci = R.categorie.introiti, r = (n) => ci.righe.find((x) => x.nome === n);
    near(r('consulenza').mese_corrente, 150); near(r('ripetizioni').mese_corrente, 20);
    near(r('consulenza').anno_corrente, 250); near(r('ripetizioni').anno_corrente, 50); near(r('proventi piscina').anno_corrente, 600);
    near(ci.totali.anno_corrente, R.totali.introiti); near(R.categorie.spese.totali.anno_corrente, R.totali.spese);
    const so = E.ok('planReport', { solo_oggi: true });
    assert.strictEqual(so.categorie.solo_oggi, true);
    assert.deepStrictEqual(so.categorie.introiti.righe.map((x) => [x.nome, x.anno_corrente]), [['ripetizioni', 20]]);
    assert.strictEqual(so.categorie.spese.righe.find((x) => x.nome === 'energia').anno_corrente, 80, 'senza i 90 del 1° novembre');
    near(so.categorie.spese.totali.mese_corrente, 530);
  });
  test('report su database vuoto: tutti zeri, nessun errore', () => {
    const v = fresh(), r = v.ok('planReport', {});
    near(r.totali.saldo, 0); assert.strictEqual(r.totali.risparmio_pct, null); assert.strictEqual(r.totali.mese_migliore, null);
    assert.deepStrictEqual(r.categorie.spese.righe, []); near(v.ok('planIntroiti', {}).totali.totale, 0); near(v.ok('planSpese', {}).totali.totale, 0);
  });
}

section('Pianificatore: importazione CSV delle spese');
{
  const I = fresh();
  const csvA = 'data;descrizione;importo;categoria\n' +
    '15/10/2026;Assicurazione auto;-120,50;assicurazioni\n' + '16/10/2026;Caffè;1,20;\n' + '16/10/2026;Caffè;1,20;\n' +
    '31/02/2026;Impossibile;10;\n' + '17/10/2026;Senza importo;;\n' + '18/10/2026;Categoria con virgola;5;"a,b"\n';
  test('anteprima: conta nuove ed errori, annuncia le categorie nuove e non scrive nulla', () => {
    const p = I.ok('planImportPreview', { csv: csvA, filename: 'banca.csv' });
    assert.deepStrictEqual([p.conteggi.righe, p.conteggi.nuove, p.conteggi.duplicate, p.conteggi.errori], [6, 3, 0, 3]);
    assert.deepStrictEqual(p.nuove_categorie, ['assicurazioni']); near(p.totale_nuove, 122.9);
    assert.strictEqual(p.esito, 'anteprima'); assert.strictEqual(p.intestazioni.riconosciute.length, 4);
    assert.ok(p.righe.some((r) => r.stato === 'errore' && /importo/.test(r.messaggio)) && p.righe.some((r) => r.stato === 'errore' && /virgole/.test(r.messaggio)));
    assert.strictEqual(planRows(I, 'PianoSpese').length, 0); assert.strictEqual(planRows(I, 'ImportLog').length, 0);
    assert.strictEqual(I.ok('bootstrap').settings.piano_categorie_spese, '');
  });
  test('conferma: inserisce le valide (segno meno ignorato), crea la categoria, registra l\'importazione', () => {
    const r = I.ok('planImportCommit', { csv: csvA, filename: 'banca.csv' });
    assert.strictEqual(r.esito, 'completata'); assert.strictEqual(r.inserite, 3); assert.ok(/1 categoria creata/.test(r.messaggio), r.messaggio);
    const rows = planRows(I, 'PianoSpese');
    const ass = rows.find((x) => x.descrizione === 'Assicurazione auto');
    near(ass.importo, 120.5); assert.strictEqual(ass.origine, 'importazione'); assert.strictEqual(ass.data, '2026-10-15'); assert.strictEqual(ass.categoria, 'assicurazioni');
    assert.ok(I.ok('planSpese', {}).categorie_disponibili.includes('assicurazioni'));
    const log = planRows(I, 'ImportLog'); assert.strictEqual(log.length, 1); assert.strictEqual(log[0].tabella, 'PianoSpese'); assert.strictEqual(log[0].inserite, 3);
  });
  test('reimport dello stesso file: tutto duplicato; due spese davvero uguali nello stesso giorno non si perdono', () => {
    const r = I.ok('planImportCommit', { csv: csvA });
    assert.strictEqual(r.inserite, 0); assert.strictEqual(r.conteggi.duplicate, 3); assert.strictEqual(r.esito, 'nessuna riga inserita');
    assert.strictEqual(planRows(I, 'PianoSpese').filter((x) => x.descrizione === 'Caffè').length, 2, 'i due caffè identici sono stati importati entrambi');
    const tre = 'data;descrizione;importo\n16/10/2026;Caffè;1,20\n16/10/2026;Caffè;1,20\n16/10/2026;Caffè;1,20\n';
    const p = I.ok('planImportCommit', { csv: tre });
    assert.deepStrictEqual([p.conteggi.nuove, p.conteggi.duplicate], [1, 2], 'nel database ce n\'erano già 2');
    assert.strictEqual(planRows(I, 'PianoSpese').filter((x) => x.descrizione === 'Caffè').length, 3);
  });
  test('modalità «solo se tutto valido»: con errori non scrive nulla', () => {
    const n = planRows(I, 'PianoSpese').length;
    const r = I.ok('planImportCommit', { csv: 'data;descrizione;importo\n20/10/2026;Valida;5\n31/02/2026;Rotta;5\n', strict: true });
    assert.strictEqual(r.esito, 'annullata'); assert.strictEqual(planRows(I, 'PianoSpese').length, n);
  });
  test('intestazioni alternative (causale, data operazione, uscite), ID esplicito per evitare duplicati', () => {
    const r = I.ok('planImportCommit', { csv: 'Causale;Data operazione;Uscite;id\nBolletta luce;20/10/2026;55,00;PSP-TESTID01\n' });
    assert.strictEqual(r.inserite, 1);
    assert.strictEqual(I.ok('get', { table: 'PianoSpese', id: 'PSP-TESTID01' }).record.descrizione, 'Bolletta luce');
    const again = I.ok('planImportCommit', { csv: 'descrizione;data;importo;id\nAltro;21/10/2026;9;PSP-TESTID01\n' });
    assert.strictEqual(again.inserite, 0); assert.ok(again.righe[0].messaggio.includes('ID già presente'));
  });
  test('file non valido: intestazioni mancanti, vuoto, troppe righe', () => {
    assert.strictEqual(lastErr(I, 'planImportPreview', { csv: 'data;descrizione\n15/10/2026;x\n' }).code, 'INTESTAZIONI');
    assert.strictEqual(lastErr(I, 'planImportPreview', { csv: '' }).code, 'FILE');
    const big = 'data;descrizione;importo\n' + Array.from({ length: 2001 }, (_, i) => '01/10/2026;Riga ' + i + ';1').join('\n');
    assert.strictEqual(lastErr(I, 'planImportPreview', { csv: big }).code, 'FILE');
  });
  test('template scaricabile, vuoto o con riga di esempio; colonne documentate', () => {
    const v = I.ok('planImportTemplate', { esempio: false }), x = I.ok('planImportTemplate', { esempio: true });
    assert.ok(v.csv.startsWith('﻿data;descrizione;importo;categoria;note;id')); assert.ok(x.csv.length > v.csv.length && x.csv.includes('Affitto studio'));
    const sp = I.ok('planImportSpecs'); assert.deepStrictEqual(sp.cols.filter((c) => c.req).map((c) => c.n), ['data', 'descrizione', 'importo']);
  });
  test('selezione multipla: modifica in blocco della categoria (tutto o niente) ed eliminazione', () => {
    const ids = planRows(I, 'PianoSpese').filter((x) => x.descrizione === 'Caffè').map((x) => x.id);
    const r = I.ok('bulkUpdate', { table: 'PianoSpese', ids, changes: { categoria: 'colazioni' } });
    assert.strictEqual(r.aggiornati, 3); assert.ok(planRows(I, 'PianoSpese').filter((x) => x.descrizione === 'Caffè').every((x) => x.categoria === 'colazioni'));
    assert.ok(I.ok('planSpese', {}).categorie_disponibili.includes('colazioni'), 'categoria nuova creata anche dalla modifica in blocco');
    assert.strictEqual(lastErr(I, 'bulkUpdate', { table: 'PianoSpese', ids, changes: { importo: 5 } }).code, 'VALIDAZIONE', 'solo campi in lista bianca');
    const before = JSON.stringify(planRows(I, 'PianoSpese'));
    assert.strictEqual(lastErr(I, 'bulkUpdate', { table: 'PianoSpese', ids, changes: { data: '31/02/2026' } }).code, 'VALIDAZIONE');
    assert.strictEqual(JSON.stringify(planRows(I, 'PianoSpese')), before, 'nulla modificato');
    const d = I.ok('bulkRemove', { table: 'PianoSpese', ids }); assert.strictEqual(d.eliminati, 3); assert.strictEqual(d.bloccati.length, 0);
    const vi = I.ok('planSave', { table: 'PianoIntroiti', record: { data: '2026-10-10', importo: 5, descrizione: 'x', categoria: 'consulenza' } }).record;
    assert.strictEqual(I.ok('bulkUpdate', { table: 'PianoIntroiti', ids: [vi.id], changes: { categoria: 'proventi piscina', note: 'ok' } }).aggiornati, 1);
  });
}

section('Pianificatore: backup e non interferenza con il resto dell\'app');
{
  test('backup JSON e ripristino includono le voci del pianificatore; il report si ripresenta identico', () => {
    const b = E.ok('exportJson'), parsed = JSON.parse(b.text);
    assert.strictEqual(parsed.conteggi.PianoIntroiti, 3); assert.strictEqual(parsed.conteggi.PianoSpese, 4);
    const f = fresh();
    const p = f.ok('jsonPreview', { text: b.text }); assert.strictEqual(p.n_errori, 0); assert.strictEqual(p.nuovi.PianoSpese, 4);
    const r = f.ok('jsonCommit', { text: b.text }); assert.strictEqual(r.esito, 'completata');
    assert.deepStrictEqual(f.ok('planReport', {}), E.ok('planReport', {}));
    assert.deepStrictEqual(f.ok('planIntroiti', { mese: '2026-11' }), E.ok('planIntroiti', { mese: '2026-11' }));
    assert.strictEqual(f.ok('jsonCommit', { text: b.text }).inserite, 0, 'secondo ripristino: nulla di nuovo');
  });
  test('un backup vecchio (senza le tabelle del pianificatore) si ripristina senza errori', () => {
    const old = JSON.parse(E.ok('exportJson').text); delete old.tabelle.PianoIntroiti; delete old.tabelle.PianoSpese; delete old.conteggi.PianoIntroiti; delete old.conteggi.PianoSpese;
    const f = fresh(); assert.strictEqual(f.ok('jsonCommit', { text: JSON.stringify(old) }).esito, 'completata');
  });
  test('NON INTERFERENZA: report, dashboard, costi, compensi e attività identici prima e dopo l\'uso del pianificatore', () => {
    const n = fresh(); const c = mk.sog(n, 'Cliente'); const s = mk.srv(n, 'Consulenza', 'oraria', 50, { categoria: 'consulenza' });
    const a = saveAtt(n, { data: '2026-10-05', durata_min: 60, cliente_id: c.id, servizio_id: s.id });
    n.ok('save', { table: 'Spese', record: { data: '2026-10-06', descrizione: 'Pedaggio', categoria: 'pedaggio', costo_effettivo: 12.4, attivita_id: a.id } });
    const snap = () => JSON.stringify([n.ok('report', { filters: { periodo: 'tutto' } }), n.ok('dashboard', { filters: { periodo: 'tutto' } }), n.ok('list', { table: 'Spese', filters: {} }),
      n.ok('list', { table: 'Compensi', filters: {} }), n.ok('list', { table: 'Attivita', filters: {} }), ['Compensi', 'Pagamenti', 'Documenti', 'Anticipi', 'Spese', 'Attivita', 'Soggetti', 'Servizi'].map((t) => planRows(n, t))]);
    const before = snap();
    n.ok('planIntroiti', {}); n.ok('planSpese', {}); n.ok('planReport', {}); // sola lettura
    assert.strictEqual(snap(), before, 'le letture del pianificatore non modificano nulla');
    n.ok('planSave', { table: 'PianoSpese', record: { data: '2026-10-07', importo: 999, descrizione: 'Affitto', categoria: 'pedaggio' } });
    n.ok('planSave', { table: 'PianoIntroiti', record: { data: '2026-10-08', importo: 888, descrizione: 'Piscina', categoria: 'consulenza' }, ripeti: 3 });
    n.ok('planImportCommit', { csv: 'data;descrizione;importo;categoria\n01/10/2026;Importata;77;pedaggio\n' });
    assert.strictEqual(snap(), before, 'scrivere nel pianificatore non cambia report, dashboard, costi, compensi né attività');
    assert.strictEqual(planRows(n, 'Spese').length, 1); assert.strictEqual(planRows(n, 'PianoSpese').length, 2);
  });
  test('le categorie del pianificatore non alterano gli elenchi di Impostazioni (servizi e costi)', () => {
    const st = E.ok('bootstrap').settings, def = fresh().ok('bootstrap').settings;
    assert.strictEqual(st.categorie_servizio, def.categorie_servizio); assert.strictEqual(st.categorie_spesa, def.categorie_spesa);
  });
}

// ------------------------------------------------------------------------------------
section('Sicurezza e struttura del codice');
{
  test('nessun segreto/token nel codice e nessun endpoint anonimo (doGet con controllo accessi)', () => {
    const dir = path.join(__dirname, '..', 'src');
    const all = fs.readdirSync(dir).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
    all.forEach(([f, s]) => assert.ok(!/(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{8,}/i.test(s), 'possibile segreto in ' + f));
    assert.ok(/function doGet[\s\S]{0,80}checkAccess_\(\)/.test(fs.readFileSync(path.join(dir, 'Api.gs'), 'utf8')));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'appsscript.json'), 'utf8')).webapp.access, 'MYSELF');
  });
  test('account non autorizzato respinto', () => {
    const e = fresh();
    e.run(`Session.getActiveUser = function(){ return { getEmail: function(){ return 'estraneo@example.com'; } }; };`);
    const r = e.call('bootstrap'); assert.strictEqual(r.ok, false); assert.strictEqual(r.error.code, 'ACCESSO');
  });
  test('scritture serializzate con LockService', () => {
    const e = fresh(); const n = e.state.locks;
    mk.sog(e, 'X'); assert.ok(e.state.locks > n);
  });
  test('client: la logica di calcolo duplicata in App.html coincide con Core.gs', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.html'), 'utf8');
    const m = /\/\/ <shared:calc>([\s\S]*?)\/\/ <\/shared:calc>/.exec(html);
    assert.ok(m, 'blocco shared:calc non trovato');
    const vm = require('vm'); const c = vm.createContext({}); vm.runInContext(m[1], c);
    const e = createEnv();
    for (let min = 0; min <= 130; min++) for (const step of [0, 15, 30]) assert.strictEqual(c.roundBillable(min, step), e.run(`roundBillable_(${min},${step})`));
    const cases = [{ modalita: 'oraria', tariffa: 50, durata_min: 40, durata_fatt_min: 45 }, { modalita: 'giornaliera', tariffa: 200, quantita: 2 }, { modalita: 'fisso', tariffa: 95 }, { modalita: 'nessuno', tariffa: 5 }, { modalita: 'oraria', tariffa: '' }, { modalita: 'giornaliera', tariffa: 200, quantita: '' }];
    cases.forEach(x => assert.strictEqual(c.computeCompenso(x), e.run(`computeCompenso_(${JSON.stringify(x)})`), JSON.stringify(x)));
  });
}

console.log('\n' + (failed ? '✗ ' + failed + ' test falliti' : '✓ tutti i test superati') + ' (' + passed + ' ok, ' + failed + ' ko)');
process.exit(failed ? 1 : 0);
