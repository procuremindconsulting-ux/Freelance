/**
 * Bulk.gs — operazioni su più elementi selezionati: modifica in blocco, eliminazione,
 * emissione fattura e registrazione incasso sui compensi.
 * La modifica in blocco valida PRIMA tutti i record (senza scrivere): se anche uno solo
 * non è valido non viene modificato nulla; solo dopo scrive.
 */

/** Campi modificabili in blocco, per tabella (lista bianca lato server). */
var BULK_ALLOWED = {
  Attivita: ['data', 'cliente_id', 'committente_id', 'servizio_id', 'opportunita_id', 'trattamento_fiscale', 'stato_compenso', 'note'],
  Soggetti: ['tipo', 'attivo', 'committente_predefinito_id', 'note'],
  Servizi: ['categoria', 'descrizione', 'modalita_prezzo', 'tariffa', 'durata_giornata_min', 'arrotondamento_min', 'trattamento_fiscale', 'accantonamento_pct', 'ritenuta_pct', 'attivo'],
  Opportunita: ['stato', 'servizio_id', 'cliente_id', 'data_chiusura', 'note'],
  Compensi: ['stato_compenso', 'committente_id', 'trattamento_fiscale', 'accantonamento_pct', 'ritenuta_pct', 'data_maturazione', 'note'],
  Spese: ['data', 'categoria', 'committente_id', 'stato_riconoscimento', 'e_trasferta', 'importo_riconosciuto', 'opportunita_id', 'note'],
  PianoIntroiti: ['data', 'categoria', 'note'],
  PianoSpese: ['data', 'categoria', 'note']
};

function bulkLabel_(table, r) {
  var t = r.nome || r.descrizione || '';
  if (table === 'Attivita') t = (r.data || '') + ' ' + ((r.servizio_id && (findById_('Servizi', r.servizio_id) || {}).nome) || r.descrizione || '');
  if (table === 'Compensi') t = (r.data_maturazione || '') + ' ' + (r.descrizione || '');
  return String(t).trim() || r.id;
}

function bulkIds_(ids) {
  var seen = {}, out = [];
  (ids || []).forEach(function (id) { id = String(id); if (id && !seen[id]) { seen[id] = true; out.push(id); } });
  if (!out.length) throw new AppError('VALIDAZIONE', 'Nessun elemento selezionato.');
  if (out.length > 500) throw new AppError('VALIDAZIONE', 'Troppi elementi (' + out.length + '): massimo 500 per volta.');
  return out;
}

function saveByTable_(table, rec, dry) {
  switch (table) {
    case 'Attivita': return saveAttivita_(rec, dry);
    case 'Soggetti': return saveSoggetto_(rec, dry);
    case 'Servizi': return saveServizio_(rec, dry);
    case 'Opportunita': return saveOpportunita_(rec, dry);
    case 'Compensi': return saveCompenso_(rec, dry);
    case 'Spese': return saveSpesa_(rec, dry);
    case 'PianoIntroiti': return savePianoIntroito_(rec, dry);
    case 'PianoSpese': return savePianoSpesa_(rec, dry);
    default: throw new AppError('TABELLA', 'Modifica in blocco non disponibile per ' + table);
  }
}

function bulkUpdate_(table, ids, changes) {
  var allowed = BULK_ALLOWED[table];
  if (!allowed) throw new AppError('TABELLA', 'Modifica in blocco non disponibile per ' + table);
  ids = bulkIds_(ids);
  var ch = {}, n = 0;
  Object.keys(changes || {}).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw new AppError('VALIDAZIONE', 'Campo non modificabile in blocco: ' + k);
    ch[k] = changes[k] === null || changes[k] === undefined ? '' : changes[k]; n++;
  });
  if (!n) throw new AppError('VALIDAZIONE', 'Nessun campo da modificare: spunta o compila almeno un campo.');

  function inputFor(id) {
    var inp = Object.assign({ id: id }, ch);
    if (table === 'Attivita' && 'cliente_id' in ch && !('committente_id' in ch)) { // il committente segue il nuovo cliente
      var c = ch.cliente_id ? findById_('Soggetti', ch.cliente_id) : null;
      inp.committente_id = c ? (c.committente_predefinito_id || c.id) : '';
    }
    return inp;
  }
  var errors = [];
  ids.forEach(function (id) {
    var rec = findById_(table, id);
    if (!rec) { errors.push({ id: id, label: id, messaggio: 'Record non trovato' }); return; }
    try { saveByTable_(table, inputFor(id), true); }
    catch (e) { errors.push({ id: id, label: bulkLabel_(table, rec), messaggio: e instanceof AppError ? e.message : String(e.message || e) }); }
  });
  if (errors.length) {
    var e0 = new AppError('VALIDAZIONE', 'Non è stato modificato nulla: ' + errors.length + ' elementi su ' + ids.length + ' non sono validi con queste modifiche. Primo problema: «' + errors[0].label + '»: ' + errors[0].messaggio, errors);
    throw e0;
  }
  var done = 0, failed = [];
  ids.forEach(function (id) {
    var rec = findById_(table, id);
    try { saveByTable_(table, inputFor(id), false); done++; }
    catch (e) { failed.push({ id: id, label: bulkLabel_(table, rec), messaggio: e.message }); }
  });
  return { aggiornati: done, errori: failed, totale: ids.length };
}

function bulkRemove_(table, ids) {
  if (!BULK_ALLOWED[table]) throw new AppError('TABELLA', 'Eliminazione in blocco non disponibile per ' + table);
  ids = bulkIds_(ids);
  var done = 0, blocked = [];
  ids.forEach(function (id) {
    var rec = findById_(table, id);
    if (!rec) { blocked.push({ id: id, label: id, messaggio: 'Già eliminato' }); return; }
    var label = bulkLabel_(table, rec);
    try { removeRecord_(table, id); done++; }
    catch (e) { blocked.push({ id: id, label: label, messaggio: e.message }); }
  });
  return { eliminati: done, bloccati: blocked, totale: ids.length };
}

/** Risolve i compensi dai compensi stessi o dalle attività selezionate. */
function bulkCompensi_(ids, by) {
  ids = bulkIds_(ids);
  var comps = readTable_('Compensi');
  if (by === 'attivita') {
    var set = {}; ids.forEach(function (i) { set[i] = true; });
    return comps.filter(function (c) { return c.attivita_id && set[c.attivita_id]; });
  }
  var byId = indexBy_(comps, 'id');
  return ids.map(function (i) { return byId[i]; }).filter(Boolean);
}

function bulkCtx_() { return buildCtx_(allData_(), readSettings_()); }

/** Assegna un anticipo ai compensi selezionati (o alle attività selezionate), dal più vecchio. */
function bulkAlloca_(p) {
  var comps = bulkCompensi_(p.ids, p.by);
  return anticipoAlloca_({ anticipo_id: p.anticipo_id, compenso_ids: comps.map(function (c) { return c.id; }) });
}

/** Registra un incasso pari al residuo su ogni compenso maturato non ancora pagato per intero. */
function bulkIncasso_(p) {
  var comps = bulkCompensi_(p.ids, p.by), ctx = bulkCtx_();
  var plan = [], skipped = [];
  comps.forEach(function (c) {
    var v = compensoView_(c, ctx);
    if (!v.maturato) { skipped.push({ label: bulkLabel_('Compensi', c), messaggio: 'previsto: non ancora maturato' }); return; }
    if (v.residuo <= 0) { skipped.push({ label: bulkLabel_('Compensi', c), messaggio: 'già incassato per intero' }); return; }
    plan.push({ compenso_id: c.id, data: p.data, importo: v.residuo, metodo: p.metodo, pagatore_id: p.pagatore_id || '', note: p.note || '' });
  });
  if (!plan.length) throw new AppError('VALIDAZIONE', 'Nessun compenso da incassare tra quelli selezionati (' + skipped.length + ' saltati: previsti o già incassati).', skipped);
  plan.forEach(function (r) { savePagamento_(r, true); }); // validazione di tutti prima di scrivere
  plan.forEach(function (r) { savePagamento_(r, false); });
  return { registrati: plan.length, saltati: skipped };
}

/** Emette una fattura (documento) per l'importo ancora da documentare di ogni compenso maturato con fattura. */
function bulkFattura_(p) {
  var comps = bulkCompensi_(p.ids, p.by), ctx = bulkCtx_();
  var plan = [], skipped = [];
  comps.forEach(function (c) {
    var v = compensoView_(c, ctx), label = bulkLabel_('Compensi', c);
    if (!v.maturato) { skipped.push({ label: label, messaggio: 'previsto: non ancora maturato' }); return; }
    if (v.fattura !== 'si') { skipped.push({ label: label, messaggio: 'il trattamento fiscale non prevede fattura' }); return; }
    if (v.da_documentare <= 0) { skipped.push({ label: label, messaggio: 'già documentato per intero' }); return; }
    plan.push({ compenso_id: c.id, tipo: p.tipo || 'fattura', numero: p.numero || '', data: p.data, importo: v.da_documentare, stato: p.stato || 'emesso', note: p.note || '' });
  });
  if (!plan.length) throw new AppError('VALIDAZIONE', 'Nessun compenso da fatturare tra quelli selezionati (' + skipped.length + ' saltati).', skipped);
  plan.forEach(function (r) { saveDocumento_(r, true); });
  plan.forEach(function (r) { saveDocumento_(r, false); });
  return { emesse: plan.length, saltati: skipped };
}
