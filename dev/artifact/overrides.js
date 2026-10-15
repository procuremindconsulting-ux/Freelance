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
  const silvio = await sv('Soggetti', { nome: 'Silvio (esempio)', ruoli: 'committente' });
  const vos = await sv('Soggetti', { nome: 'VOS (esempio)', tipo: 'azienda', ruoli: 'cliente', committente_predefinito_id: silvio.id });
  const pages = await sv('Soggetti', { nome: 'Pages Italia (esempio)', tipo: 'azienda', ruoli: 'cliente,committente' });
  const gen = await sv('Soggetti', { nome: 'Anna Bianchi, genitore (esempio)', ruoli: 'cliente,pagatore' });
  const cons = await sv('Servizi', { nome: 'Consulenza (esempio)', categoria: 'consulenza', modalita_prezzo: 'oraria', tariffa: 50, fatturabile_default: 'si', colore: '#0f766e' });
  const rip = await sv('Servizi', { nome: 'Ripetizioni (esempio)', categoria: 'ripetizioni', modalita_prezzo: 'oraria', tariffa: 25, colore: '#b45309' });
  const gio = await sv('Servizi', { nome: 'Giornata in azienda (esempio)', categoria: 'consulenza', modalita_prezzo: 'giornaliera', tariffa: 280, arrotondamento_min: 0, colore: '#1d4ed8' });
  const pro = await sv('Servizi', { nome: 'Promozione mutualistica (esempio)', categoria: 'promozione mutualistica', modalita_prezzo: 'nessuno', colore: '#7c3aed' });
  const today = ymdNow(), d = (n) => addDaysC(today, n);
  const opp = await sv('Opportunita', { nome: 'Contratto Pages Italia (esempio)', cliente_id: pages.id, servizio_id: pro.id, data_apertura: d(-20) });
  await sv('Attivita', { data: today, ora_inizio: '09:00', ora_fine: '09:40', cliente_id: vos.id, servizio_id: cons.id, descrizione: 'Call riorganizzazione acquisti' });
  const a2 = await sv('Attivita', { data: d(-1), durata_min: 95, cliente_id: vos.id, committente_id: silvio.id, servizio_id: cons.id, descrizione: 'Analisi fornitori' });
  await sv('Attivita', { data: d(-2), durata_min: 480, cliente_id: pages.id, servizio_id: gio.id, descrizione: 'Giornata on site' });
  await sv('Attivita', { data: d(-3), durata_min: 60, cliente_id: gen.id, servizio_id: rip.id, descrizione: 'Ripetizione di matematica' });
  await sv('Attivita', { data: d(-4), durata_min: 50, cliente_id: pages.id, servizio_id: pro.id, opportunita_id: opp.id, descrizione: 'Incontro 1' });
  const a6 = await sv('Attivita', { data: d(-9), durata_min: 70, cliente_id: pages.id, servizio_id: pro.id, opportunita_id: opp.id, descrizione: 'Incontro 2' });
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
