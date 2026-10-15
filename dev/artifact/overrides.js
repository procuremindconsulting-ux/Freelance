/* Adattamenti per l'artefatto: download tramite capability, dati di esempio opt-in. */
function downloadText(filename, text) {
  (async () => {
    try {
      const d = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (!d) throw new Error('non disponibile');
      await d.save({ filename, data: text });
      toast('File salvato: ' + filename, 'ok');
    } catch (e) {
      if (e && e.code === 'declined') return;
      toast('Download non disponibile in questa vista (' + ((e && e.message) || 'errore') + ')', 'err');
    }
  })();
}

async function loadDemo() {
  const A = (m, p) => api(m, p);
  const have = (await A('list', { table: 'Soggetti', filters: {} })).rows.some((x) => x.nome === 'VOS (esempio)');
  if (have) { toast('I dati di esempio sono già presenti', ''); return; }
  const sv = (table, record) => A('save', { table, record });
  const reg = regimi(), FORF = (reg[0] || {}).nome, NOFAT = (reg.find((r) => r.fattura === 'no') || reg[0] || {}).nome;
  const silvio = await sv('Soggetti', { nome: 'Silvio (esempio)', ruoli: 'committente' });
  const vos = await sv('Soggetti', { nome: 'VOS (esempio)', tipo: 'azienda', ruoli: 'cliente', committente_predefinito_id: silvio.id });
  const pages = await sv('Soggetti', { nome: 'Pages Italia (esempio)', tipo: 'azienda', ruoli: 'cliente,committente' });
  const gen = await sv('Soggetti', { nome: 'Anna Bianchi, genitore (esempio)', ruoli: 'cliente,pagatore' });
  const cons = await sv('Servizi', { nome: 'Consulenza (esempio)', codice: 'CONS01', categoria: 'consulenza', modalita_prezzo: 'oraria', tariffa: 50, trattamento_fiscale: FORF, colore: '#0f766e' });
  const rip = await sv('Servizi', { nome: 'Ripetizioni (esempio)', codice: 'RIP01', categoria: 'ripetizioni', modalita_prezzo: 'oraria', tariffa: 25, trattamento_fiscale: NOFAT, colore: '#b45309' });
  const gio = await sv('Servizi', { nome: 'Giornata in azienda (esempio)', codice: 'GIO01', categoria: 'consulenza', modalita_prezzo: 'giornaliera', tariffa: 280, arrotondamento_min: 0, trattamento_fiscale: FORF, colore: '#1d4ed8' });
  const pro = await sv('Servizi', { nome: 'Promozione mutualistica (esempio)', codice: 'PRO01', categoria: 'promozione mutualistica', modalita_prezzo: 'nessuno', colore: '#7c3aed' });
  const today = ymdNow(), d = (n) => addDaysC(today, n);
  const opp = await sv('Opportunita', { nome: 'Contratto Pages Italia (esempio)', cliente_id: pages.id, servizio_id: pro.id, data_apertura: d(-20) });
  await sv('Attivita', { data: today, ora_inizio: '09:00', ora_fine: '09:40', cliente_id: vos.id, servizio_id: cons.id });
  const a2 = await sv('Attivita', { data: d(-1), durata_min: 95, cliente_id: vos.id, committente_id: silvio.id, servizio_id: cons.id });
  await sv('Attivita', { data: d(-2), durata_min: 480, cliente_id: pages.id, servizio_id: gio.id });
  await sv('Attivita', { data: d(-3), durata_min: 60, cliente_id: gen.id, servizio_id: rip.id });
  await sv('Attivita', { data: d(-4), durata_min: 50, cliente_id: pages.id, servizio_id: pro.id, opportunita_id: opp.id });
  const a6 = await sv('Attivita', { data: d(-9), durata_min: 70, cliente_id: pages.id, servizio_id: pro.id, opportunita_id: opp.id });
  await sv('Attivita', { data: d(5), durata_min: 120, cliente_id: pages.id, servizio_id: cons.id }); // pianificata: compenso previsto
  const comps = (await A('list', { table: 'Compensi', filters: {} })).rows;
  const c = comps.find((x) => x.attivita_id === a2.id);
  await sv('Pagamenti', { compenso_id: c.id, importo: 40, metodo: 'bonifico', data: d(-1) });
  await sv('Documenti', { compenso_id: c.id, numero: '12/2026', data: d(-1), importo: c.importo_lordo });
  await sv('Spese', { data: d(-9), descrizione: 'Trasferta Milano (esempio)', categoria: 'trasferta', e_trasferta: 'si', costo_effettivo: 14.5, importo_addebitato: 95, attivita_id: a6.id });
  await refreshRefs();
  toast('Dati di esempio caricati (i nomi finiscono con «esempio»)', 'ok');
  render();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('#iDemo');
  if (b) guard(b, loadDemo);
});

/* =====================================================================
   Importazione una tantum preparata da Claude (doc «ftimport» nell'archivio privato):
   anteprima con controllo duplicati e importi, poi conferma.
   ===================================================================== */
async function readPendingImport(id) {
  id = id || 'ftimport';
  try {
    if (FT.Store.backend === 'db') { const s = await FT.Store.coll.doc(id).get(); return s.exists ? s.data() : null; }
    if (FT.Store.backend === 'local') { const t = localStorage.getItem(id === 'ftimport' ? 'ft_import' : 'ft_' + id); return t ? JSON.parse(t) : null; }
  } catch (e) { /* nessuna importazione pronta */ }
  return null;
}
async function writeImportState(patch, id) {
  id = id || 'ftimport';
  try {
    if (FT.Store.backend === 'db') await FT.Store.coll.doc(id).update(patch);
    else if (FT.Store.backend === 'local') { const k = id === 'ftimport' ? 'ft_import' : 'ft_' + id; const p = JSON.parse(localStorage.getItem(k) || '{}'); localStorage.setItem(k, JSON.stringify(Object.assign(p, patch))); }
  } catch (e) { /* ignora */ }
}
const impNorm = (s) => normTxt(s).replace(/\s+/g, ' ').trim();

async function buildImportPlan(p) {
  const [sog, srvs, att] = await Promise.all(['Soggetti', 'Servizi', 'Attivita'].map((t) => api('list', { table: t, filters: {} }).then((r) => r.rows)));
  const sogByName = {}; sog.forEach((s) => { sogByName[impNorm(s.nome)] = s; });
  const srvByCod = {}; srvs.forEach((s) => { if (s.codice) srvByCod[String(s.codice).trim().toLowerCase()] = s; });
  const existing = new Set(att.map((a) => [a.data, a.cliente_id, a.servizio_id, Number(a.durata_min) || 0].join('|')));
  const batch = new Set(), newClients = [], seen = {};
  const plan = { rows: [], dup: [], noSrv: [], diff: [], newClients, totale: 0, escluse: p.escluse || [] };
  (p.righe || []).forEach((r) => {
    const cn = impNorm(r.cliente), cl = sogByName[cn];
    if (!cl && !seen[cn]) { seen[cn] = true; newClients.push(String(r.cliente).trim()); }
    const srv = srvByCod[String(r.codice).trim().toLowerCase()];
    if (!srv) { plan.noSrv.push(r); return; }
    const dur = /trasf/i.test(r.tipologia) ? 0 : Math.round(Number(r.q) * 60);
    const step = Number(srv.arrotondamento_min) || 0;
    const atteso = srv.modalita_prezzo === 'oraria' ? computeCompenso({ modalita: 'oraria', tariffa: srv.tariffa, durata_min: dur, durata_fatt_min: roundBillable(dur, step) })
      : srv.modalita_prezzo === 'fisso' ? computeCompenso({ modalita: 'fisso', tariffa: srv.tariffa }) : null;
    if (atteso !== null && Math.abs(atteso - Number(r.importo)) > 0.01) plan.diff.push({ r, atteso });
    const key = [r.data, cl ? cl.id : 'NEW:' + cn, srv.id, dur].join('|');
    if ((cl && existing.has(key)) || batch.has(key)) { plan.dup.push(r); return; }
    batch.add(key);
    plan.rows.push({ r, srv, dur, cn });
    plan.totale += Number(r.importo);
  });
  return plan;
}

function importPlanHtml(p, plan) {
  const list = (arr, fn, n) => arr.slice(0, n || 8).map((x) => '<div>• ' + esc(fn(x)) + '</div>').join('') + (arr.length > (n || 8) ? '<div>… e altri ' + (arr.length - (n || 8)) + '</div>' : '');
  const lbl = (r) => dIt(r.data) + ' · ' + r.cliente + ' · ' + r.codice + ' · ' + String(r.q).replace('.', ',') + (/trasf/i.test(r.tipologia) ? ' (trasferta)' : ' h');
  return '<div class="notice"><b>' + esc(p.fonte) + '</b><br>Importazione preparata con i dati del tuo foglio. Controlla il riepilogo e conferma.</div>' +
    '<div class="grid kpis" style="margin-bottom:12px"><div class="kpi"><div class="l">Attività da importare</div><div class="v">' + plan.rows.length + '</div></div>' +
    '<div class="kpi"><div class="l">Clienti da creare</div><div class="v">' + plan.newClients.length + '</div><div class="s">' + esc(plan.newClients.join(', ') || 'nessuno') + '</div></div>' +
    '<div class="kpi"><div class="l">Già presenti (saltate)</div><div class="v">' + plan.dup.length + '</div></div>' +
    '<div class="kpi"><div class="l">«Importo da fatturare» del foglio</div><div class="v">' + eur(plan.totale) + '</div><div class="s">sulle righe da importare</div></div></div>' +
    (plan.noSrv.length ? '<div class="notice warn"><b>' + plan.noSrv.length + ' righe senza servizio a catalogo</b> (codice non trovato): non verranno importate.<div class="small">' + list(plan.noSrv, lbl) + '</div></div>' : '') +
    (plan.diff.length ? '<div class="notice warn"><b>' + plan.diff.length + ' righe con importo diverso dal calcolo</b> del catalogo (tariffa × durata): vengono importate col calcolo del catalogo.<div class="small">' + list(plan.diff, (x) => lbl(x.r) + ': foglio ' + eur(x.r.importo) + ', catalogo ' + eur(x.atteso)) + '</div></div>' : '') +
    (plan.escluse.length ? '<div class="notice"><b>' + plan.escluse.length + ' righe non importate</b> perché non sono attività:<div class="small">' + list(plan.escluse, (x) => dIt(x.data) + ' · ' + x.cliente + ' · ' + x.tipologia + ' ' + eur(x.importo) + (x.fatturato ? ' (fatturato ' + x.fatturato + (x.saldato ? ', saldato' : '') + ')' : '')) + '</div></div>' : '') +
    (plan.dup.length ? '<details class="card"><summary><b>Righe già presenti (' + plan.dup.length + ')</b></summary><div class="small">' + list(plan.dup, lbl, 30) + '</div></details>' : '') +
    '<p class="small muted">Il titolo di ogni attività è il servizio a catalogo (codice del foglio); la descrizione del foglio resta come dettaglio. Tutti i compensi risultano <b>maturati</b>, da fatturare. Durate = quantità × 60 minuti; le trasferte hanno durata 0.</p>';
}

async function openImportPreview(p) {
  let plan;
  try { plan = await buildImportPlan(p); } catch (e) { toast('Anteprima importazione non riuscita: ' + e.message, 'err'); return; }
  openModal({
    title: 'Importazione dal foglio', sticky: true, body: importPlanHtml(p, plan),
    actions: [{ label: 'Più tardi', onClick: (m) => { m.close(); } },
      { label: plan.rows.length ? 'Importa ' + plan.rows.length + ' attività' : 'Chiudi', cls: 'primary', onClick: async (m) => {
        if (!plan.rows.length && !plan.newClients.length) { await writeImportState({ done: true, esito: 'nulla da importare' }); m.close(); return; }
        m.close(); await runImport(plan, p);
      } }]
  });
}

async function runImport(plan, p) {
  const ids = {}; const errors = []; let ok = 0;
  const sog = (await api('list', { table: 'Soggetti', filters: {} })).rows; sog.forEach((s) => { ids[impNorm(s.nome)] = s.id; });
  busy(true);
  try {
    for (const name of plan.newClients) { const s = await api('save', { table: 'Soggetti', record: { nome: name, tipo: 'azienda', ruoli: 'cliente' } }); ids[impNorm(name)] = s.id; }
    let i = 0;
    for (const x of plan.rows) {
      i++;
      try {
        await api('save', { table: 'Attivita', record: { data: x.r.data, cliente_id: ids[x.cn], servizio_id: x.srv.id, durata_min: x.dur, descrizione: x.r.descrizione || '', origine: 'importazione' } });
        ok++;
      } catch (e) { errors.push({ label: dIt(x.r.data) + ' ' + x.r.cliente + ' ' + x.r.codice, messaggio: e.message }); }
      if (i % 15 === 0) toast('Importazione in corso… ' + i + '/' + plan.rows.length, '');
    }
  } finally { busy(false); }
  await writeImportState({ done: true, eseguito_il: new Date().toISOString(), importate: ok, errori: errors.length });
  await refreshRefs();
  S.filters.att.periodo = 'tutto';
  toast('Importate ' + ok + ' attività' + (errors.length ? ' · ' + errors.length + ' con errore' : ''), errors.length ? 'err' : 'ok');
  if (errors.length) problemList(errors.length + ' righe non importate', errors);
  go('attivita');
}

/* Seconda importazione: servizi del catalogo + anticipo (doc «ftimport2», kind 'setup2') */
async function openSetup2(p) {
  const [srvs, sog, ants] = await Promise.all(['Servizi', 'Soggetti', 'Anticipi'].map((t) => api('list', { table: t, filters: {} }).then((r) => r.rows)));
  const have = new Set(srvs.map((x) => String(x.codice || '').trim().toLowerCase()));
  const byName = {}; sog.forEach((x) => { byName[impNorm(x.nome)] = x; });
  const newSrv = (p.servizi || []).filter((x) => !have.has(String(x.codice).toLowerCase()));
  const newAnt = (p.anticipi || []).filter((a) => {
    const c = byName[impNorm(a.committente)];
    return !ants.some((x) => c && x.committente_id === c.id && x.data === a.data && Math.abs(Number(x.importo) - a.importo) < 0.005);
  });
  const missing = [];
  newAnt.forEach((a) => { if (!byName[impNorm(a.committente)]) missing.push(a.committente); if (a.cliente && !byName[impNorm(a.cliente)]) missing.push(a.cliente); });
  const body = '<div class="notice">Servizi e anticipo preparati da Claude. Controlla e conferma.</div>' +
    '<div class="grid kpis" style="margin-bottom:12px"><div class="kpi"><div class="l">Servizi da creare</div><div class="v">' + newSrv.length + '</div><div class="s">' + (newSrv.length ? '' : 'già presenti') + '</div></div>' +
    '<div class="kpi"><div class="l">Anticipi da registrare</div><div class="v">' + newAnt.length + '</div></div></div>' +
    (newSrv.length ? '<div class="small">' + newSrv.map((x) => '• <b>' + esc(x.codice) + '</b> ' + esc(x.nome)).join('<br>') + '</div>' : '') +
    newAnt.map((a) => '<div class="notice" style="margin-top:10px"><b>Anticipo ' + eur(a.importo) + '</b> · ' + dIt(a.data) + '<br>Committente: ' + esc(a.committente) + (a.cliente ? ' · cliente: ' + esc(a.cliente) : '') + '<br>Già fatturato; metodo «' + esc(a.metodo) + '» (ipotesi). Verrà assegnato ai compensi più vecchi di ' + esc(a.cliente || a.committente) + ' (annullabile con «Annulla assegnazioni»).</div>').join('') +
    (missing.length ? '<div class="notice bad">Soggetti non trovati: ' + esc(missing.join(', ')) + '. Anticipo non registrabile.</div>' : '');
  openModal({ title: 'Servizi e anticipo', sticky: true, body, actions: [
    { label: 'Più tardi', onClick: (m) => m.close() },
    { label: newSrv.length || newAnt.length ? 'Applica' : 'Chiudi', cls: 'primary', onClick: async (m) => {
      m.close(); busy(true); const out = [];
      try {
        for (const x of newSrv) await api('save', { table: 'Servizi', record: Object.assign({ attivo: 'si' }, x) });
        out.push(newSrv.length + ' servizi creati');
        if (!missing.length) for (const a of newAnt) {
          const c = byName[impNorm(a.committente)], k = a.cliente ? byName[impNorm(a.cliente)] : null;
          const rec = await api('save', { table: 'Anticipi', record: { committente_id: c.id, cliente_id: k ? k.id : '', data: a.data, importo: a.importo, metodo: a.metodo, fattura_data: a.fattura_data || '', note: a.note || '' } });
          out.push('anticipo ' + eur(a.importo) + ' registrato');
          if (p.alloca) { const r = await api('anticipoAlloca', { anticipo_id: rec.id }); out.push('assegnato a ' + r.assegnati + ' compensi (' + eur(r.importo) + '), residuo ' + eur(r.residuo)); }
        }
        await writeImportState({ done: true, eseguito_il: new Date().toISOString(), esito: out.join('; ') }, 'ftimport2');
      } catch (e) { toast('Operazione non riuscita: ' + e.message, 'err'); }
      finally { busy(false); }
      await refreshRefs(); toast(out.join(' · '), 'ok'); go(S.view);
    } }] });
}

window.afterBoot = async function () {
  if (!S.boot || !S.boot.initialized) return;
  const p = await readPendingImport();
  if (p && !p.done && Array.isArray(p.righe)) { openImportPreview(p); return; }
  const q = await readPendingImport('ftimport2');
  if (q && !q.done && q.kind === 'setup2') openSetup2(q);
};
