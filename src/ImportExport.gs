/**
 * ImportExport.gs — importazione CSV (anteprima → conferma), esportazione CSV,
 * backup/ripristino JSON. Sola aggiunta: nessun record esistente viene sovrascritto.
 */

var MAX_IMPORT_ROWS = 2000;

/** Specifica documentata delle colonne importabili. [nome, obbligatorio, descrizione, esempio] */
var IMPORT_SPECS = {
  Soggetti: {
    label: 'Soggetti / clienti', dedup: 'ID, oppure nome uguale (maiuscole/minuscole ignorate)',
    cols: [['nome', true, 'Nome o ragione sociale', 'Mario Rossi'], ['tipo', false, 'persona | azienda | altro (default persona)', 'persona'],
      ['email', false, '', 'mario@example.com'], ['telefono', false, '', ''], ['ruoli', false, 'cliente, committente, pagatore (separati da virgola)', 'cliente'],
      ['committente_predefinito', false, 'Nome di un soggetto già presente o presente nello stesso file', ''], ['attivo', false, 'si | no (default si)', 'si'],
      ['note', false, '', ''], ['id', false, 'Se presente, serve a evitare duplicati', '']]
  },
  Servizi: {
    label: 'Servizi e tariffe', dedup: 'ID, oppure nome uguale',
    cols: [['nome', true, '', 'Consulenza'], ['categoria', false, '', 'consulenza'], ['descrizione', false, '', ''],
      ['modalita_prezzo', true, 'oraria | giornaliera | fisso | nessuno', 'oraria'], ['tariffa', false, 'Numero (es. 50 oppure 50,5)', ''],
      ['durata_giornata_min', false, 'Minuti (default da Impostazioni)', ''], ['arrotondamento_min', false, 'Minuti; 0 = nessuno (default 15 per le tariffe orarie)', ''],
      ['fatturabile_default', false, 'si | no | da_verificare', 'da_verificare'], ['trattamento_fiscale', false, 'Testo libero (scelto da te)', ''],
      ['accantonamento_pct', false, '% opzionale, sostituisce il predefinito', ''], ['ritenuta_default', false, 'si | no', 'no'], ['ritenuta_pct', false, '% opzionale', ''],
      ['committente_predefinito', false, 'Nome di un soggetto esistente', ''], ['attivo', false, 'si | no', 'si'], ['id', false, '', '']]
  },
  Attivita: {
    label: 'Attività', dedup: 'ID, oppure stessa data + ora inizio + durata + cliente + servizio + descrizione',
    cols: [['data', true, 'gg/mm/aaaa oppure aaaa-mm-gg', '15/10/2026'], ['ora_inizio', false, 'HH:MM', '09:00'], ['ora_fine', false, 'HH:MM', '10:20'],
      ['durata_min', false, 'Minuti effettivi (obbligatoria se mancano gli orari)', '80'],
      ['cliente', false, 'Nome di un soggetto già presente (oppure colonna cliente_id)', ''], ['committente', false, 'Nome (default: committente predefinito del cliente o il cliente)', ''],
      ['servizio', false, 'Nome di un servizio già presente (oppure servizio_id)', ''], ['descrizione', false, '', 'Riunione'], ['note', false, '', ''],
      ['opportunita', false, 'Nome di un\'opportunità esistente (oppure opportunita_id)', ''], ['quantita', false, 'Giornate/unità per tariffe giornaliere', ''],
      ['importo_compenso', false, 'Se compilato è trattato come importo manuale; se vuoto si calcola dalla tariffa del servizio', ''],
      ['fatturabile', false, 'si | no | da_verificare', ''], ['id', false, '', '']]
  },
  Pagamenti: {
    label: 'Pagamenti', dedup: 'ID, oppure stesso compenso + data + importo + metodo',
    cols: [['compenso_id', false, 'ID del compenso (oppure usa attivita_id)', ''], ['attivita_id', false, 'ID dell\'attività che ha già un compenso', ''],
      ['data', true, 'gg/mm/aaaa oppure aaaa-mm-gg', '20/10/2026'], ['importo', true, 'Numero > 0', '100'], ['metodo', true, 'Uno dei metodi definiti in Impostazioni', 'bonifico'],
      ['pagatore', false, 'Nome di un soggetto esistente', ''], ['note', false, '', ''], ['id', false, '', '']]
  },
  Spese: {
    label: 'Spese e trasferte', dedup: 'ID, oppure stessa data + descrizione + importo addebitato + costo effettivo',
    cols: [['data', true, 'gg/mm/aaaa oppure aaaa-mm-gg', '15/10/2026'], ['descrizione', true, '', 'Trasferta'], ['categoria', false, '', 'trasferta'],
      ['costo_effettivo', false, 'Facoltativo', ''], ['importo_addebitato', false, 'Quanto richiedi al committente', ''],
      ['committente', false, 'Nome di un soggetto esistente', ''], ['importo_riconosciuto', false, '', ''],
      ['stato_riconoscimento', false, 'non_addebitata | da_richiedere | richiesta | riconosciuta | parziale | non_riconosciuta', ''],
      ['e_trasferta', false, 'si | no', 'no'], ['attivita_id', false, '', ''], ['opportunita', false, 'Nome esistente (oppure opportunita_id)', ''],
      ['ricevuta_rif', false, '', ''], ['note', false, '', ''], ['id', false, '', '']]
  }
};

function importSpecs_() {
  return Object.keys(IMPORT_SPECS).map(function (t) {
    var s = IMPORT_SPECS[t];
    return { table: t, label: s.label, dedup: s.dedup, cols: s.cols.map(function (c) { return { n: c[0], req: c[1], d: c[2], ex: c[3] }; }) };
  });
}

function importTemplate_(table, esempio) {
  var s = IMPORT_SPECS[table];
  if (!s) throw new AppError('TABELLA', 'Tabella non importabile: ' + table);
  var hd = s.cols.map(function (c) { return c[0]; });
  var rows = esempio ? [s.cols.map(function (c) { return c[3]; })] : [];
  return { filename: 'template_' + table.toLowerCase() + '.csv', csv: toCsv_(hd, rows) };
}

// ---------- esportazione ----------

function stampName_(prefix, ext) {
  return prefix + '_' + Utilities.formatDate(new Date(), APP.TZ, 'yyyyMMdd_HHmm') + '.' + ext;
}

function exportCsv_(table) {
  if (!TABLES[table]) throw new AppError('TABELLA', 'Tabella sconosciuta');
  var hd = TABLES[table].cols.map(function (c) { return c.n; });
  var rows = readTable_(table).map(function (r) { return hd.map(function (h) { return r[h] === undefined ? '' : r[h]; }); });
  return { filename: stampName_(table.toLowerCase(), 'csv'), csv: toCsv_(hd, rows), righe: rows.length };
}

function buildBackup_() {
  var tabelle = {}, conteggi = {};
  BACKUP_TABLES.forEach(function (t) { tabelle[t] = readTable_(t); conteggi[t] = tabelle[t].length; });
  var set = readSettings_();
  return { app: 'freelance-tracker', schema_version: APP.SCHEMA_VERSION, esportato_il: nowIso_(), conteggi: conteggi, impostazioni: set, tabelle: tabelle };
}

function exportJson_() {
  var b = buildBackup_();
  return { filename: stampName_('backup_freelance', 'json'), text: JSON.stringify(b, null, 1), conteggi: b.conteggi };
}

/** Salva un file nella stessa cartella Drive del database (alternativa al download dal browser). */
function saveToDriveFolder_(filename, text, mime) {
  var file = DriveApp.getFileById(spreadsheetId_());
  var parents = file.getParents();
  var folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var out = folder.createFile(filename, text, mime);
  return { filename: filename, url: out.getUrl(), cartella: folder.getName() };
}

function backupToDrive_() {
  var b = exportJson_();
  var r = saveToDriveFolder_(b.filename, b.text, 'application/json');
  r.conteggi = b.conteggi;
  return r;
}

function exportCsvToDrive_(table) {
  var x = exportCsv_(table);
  var r = saveToDriveFolder_(x.filename, x.csv, 'text/csv');
  r.righe = x.righe;
  return r;
}

// ---------- importazione CSV ----------

function normHeader_(h) {
  return String(h || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s\-\.]+/g, '_');
}

var HEADER_ALIASES = {
  durata: 'durata_min', minuti: 'durata_min', compenso: 'importo_compenso', importo_riconosciuto_: 'importo_riconosciuto',
  ragione_sociale: 'nome', opportunita_nome: 'opportunita', cliente_nome: 'cliente', committente_nome: 'committente', servizio_nome: 'servizio'
};

/** Generatore di ID unici rispetto al DB e a quelli già emessi in questa importazione. */
function idGen_(table) {
  var issued = Object.assign({}, idMap_(table));
  return function () {
    var id = makeId_(tableDef_(table).prefix, issued, function () { return Utilities.getUuid().replace(/-/g, '').slice(0, 8); });
    issued[id] = true;
    return id;
  };
}

function nameIndex_(table, extra) {
  var m = {};
  readTable_(table).concat(extra || []).forEach(function (r) {
    var k = lower_(r.nome);
    if (k) (m[k] = m[k] || []).push(r.id);
  });
  return m;
}

/** Risolve un riferimento per ID o per nome. Restituisce {id} | {err}. */
function resolveRef_(o, base, table, idx, label) {
  var idv = String(o[base + '_id'] || '').trim();
  var nm = String(o[base] || '').trim();
  if (idv) return exists_(table, idv) || (idx && idx.pending && idx.pending[idv]) ? { id: idv } : { err: label + ': ID non trovato (' + idv + ')' };
  if (!nm) return { id: '' };
  var hit = idx[lower_(nm)];
  if (!hit || !hit.length) return { err: label + ' non trovato: «' + nm + '» (importa o crea prima il soggetto/servizio)' };
  if (hit.length > 1) return { err: label + ' ambiguo: «' + nm + '» corrisponde a più record, usa la colonna ' + base + '_id' };
  return { id: hit[0] };
}

function importCsv_(table, csvText, filename, commit, strict) {
  var spec = IMPORT_SPECS[table];
  if (!spec) throw new AppError('TABELLA', 'Tabella non importabile: ' + table);
  var parsed = parseCsv_(csvText);
  if (!parsed.headers.length) throw new AppError('FILE', 'Il file è vuoto o non è un CSV valido.');
  var hdNorm = parsed.headers.map(function (h) { var n = normHeader_(h); return HEADER_ALIASES[n] || n; });
  var known = {};
  spec.cols.forEach(function (c) { known[c[0]] = true; });
  ['cliente_id', 'committente_id', 'servizio_id', 'opportunita_id', 'pagatore_id', 'committente_predefinito_id'].forEach(function (k) { known[k] = true; });
  var riconosciute = [], ignorate = [];
  hdNorm.forEach(function (h, i) { (known[h] ? riconosciute : ignorate).push(parsed.headers[i]); });
  var mancanti = spec.cols.filter(function (c) { return c[1] && hdNorm.indexOf(c[0]) < 0; }).map(function (c) { return c[0]; });
  if (table === 'Pagamenti' && hdNorm.indexOf('compenso_id') < 0 && hdNorm.indexOf('attivita_id') < 0) mancanti.push('compenso_id o attivita_id');
  if (table === 'Attivita' && hdNorm.indexOf('durata_min') < 0 && (hdNorm.indexOf('ora_inizio') < 0 || hdNorm.indexOf('ora_fine') < 0)) mancanti.push('durata_min (oppure ora_inizio e ora_fine)');
  if (mancanti.length) throw new AppError('INTESTAZIONI', 'Intestazioni mancanti: ' + mancanti.join(', ') + '. Scarica il template per il formato corretto.');
  if (parsed.rows.length > MAX_IMPORT_ROWS) throw new AppError('FILE', 'Troppe righe (' + parsed.rows.length + '): massimo ' + MAX_IMPORT_ROWS + ' per importazione. Dividi il file.');

  var settings = readSettings_();
  var ctx = { settings: settings, exists: exists_ };
  var results = [];
  var plan = { Soggetti: [], Servizi: [], Attivita: [], Compensi: [], Pagamenti: [], Spese: [] };
  var gen = idGen_(table), genC = idGen_('Compensi');
  var idsDb = idMap_(table);
  var batchKeys = {}, batchIds = {};

  function objOf(row) {
    var o = {};
    hdNorm.forEach(function (h, i) { if (h) o[h] = row[i] === undefined ? '' : String(row[i]).trim(); });
    return o;
  }
  function push(i, status, msg, summary) { results.push({ riga: i + 1, stato: status, messaggio: msg || '', sintesi: summary || '' }); }

  // indici per nome
  var sogPending = {}, sogBatch = [];
  var objs = parsed.rows.map(objOf);

  // Soggetti: prima passata per assegnare gli ID, così committente_predefinito può riferirsi a righe dello stesso file
  if (table === 'Soggetti') {
    var existingNames = nameIndex_('Soggetti');
    objs.forEach(function (o) {
      if (!o.nome || (o.id && idsDb[o.id])) return;
      var k = lower_(o.nome);
      if (existingNames[k] || sogPending[k]) return;
      o.__id = o.id || gen();
      sogPending[k] = o.__id; sogBatch.push({ id: o.__id, nome: o.nome });
    });
  }
  var idxSog = nameIndex_('Soggetti', sogBatch);
  idxSog.pending = {}; sogBatch.forEach(function (s) { idxSog.pending[s.id] = true; });
  var idxSrv = nameIndex_('Servizi');
  var idxOpp = nameIndex_('Opportunita');
  var existingKeys = existingKeys_(table);

  objs.forEach(function (o, i) {
    try {
      var out = convertRow_(table, o, { ctx: ctx, gen: gen, genC: genC, idxSog: idxSog, idxSrv: idxSrv, idxOpp: idxOpp, idsDb: idsDb });
      if (out.error) return push(i, 'errore', out.error, out.summary);
      var key = out.key;
      if (out.rec.id && idsDb[out.rec.id]) return push(i, 'duplicata', 'ID già presente nel database: riga saltata (nessun aggiornamento)', out.summary);
      if (out.rec.id && batchIds[out.rec.id]) return push(i, 'duplicata', 'ID ripetuto nel file', out.summary);
      if (key && existingKeys[key]) return push(i, 'duplicata', 'Già presente nel database (stessa chiave: ' + spec.dedup + ')', out.summary);
      if (key && batchKeys[key]) return push(i, 'duplicata', 'Duplicata di un\'altra riga del file', out.summary);
      if (key) batchKeys[key] = true;
      if (out.rec.id) batchIds[out.rec.id] = true;
      plan[table].push(out.rec);
      (out.extra && out.extra.Compensi || []).forEach(function (c) { plan.Compensi.push(c); });
      push(i, 'nuova', '', out.summary);
    } catch (e) {
      push(i, 'errore', e instanceof AppError ? e.message : 'Errore: ' + e.message, '');
    }
  });

  var n = { righe: results.length, nuove: 0, duplicate: 0, errori: 0 };
  results.forEach(function (r) { if (r.stato === 'nuova') n.nuove++; else if (r.stato === 'duplicata') n.duplicate++; else n.errori++; });
  var summary = {
    table: table, filename: filename || '', conteggi: n, modalita: 'Solo inserimento di nuovi record: i record esistenti non vengono modificati',
    intestazioni: { riconosciute: riconosciute, ignorate: ignorate },
    anteprima: { headers: parsed.headers, rows: parsed.rows.slice(0, 5) },
    righe: results.filter(function (r) { return r.stato !== 'nuova'; }).concat(results.filter(function (r) { return r.stato === 'nuova'; })).slice(0, 300),
    commit: commit, inserite: 0, esito: 'anteprima'
  };
  if (!commit) return summary;

  if (strict && n.errori > 0) {
    logImport_(table, filename, 'strict', n, 0, 'annullata: presenti righe con errori');
    summary.esito = 'annullata'; summary.messaggio = 'Importazione annullata: ci sono righe con errori e hai scelto di importare solo file senza errori.';
    return summary;
  }
  var w = plan[table].length;
  if (w) TABLE_ORDER.forEach(function (t) { if (plan[t] && plan[t].length) insertMany_(t, plan[t]); });
  summary.inserite = w;
  summary.esito = w ? 'completata' : 'nessuna riga inserita';
  summary.messaggio = w + ' righe inserite' + (n.duplicate ? ', ' + n.duplicate + ' duplicate saltate' : '') + (n.errori ? ', ' + n.errori + ' righe con errori scartate' : '') + '.';
  logImport_(table, filename, 'inserimento', n, w, summary.esito);
  resetCache_();
  return summary;
}

function existingKeys_(table) {
  var keys = {};
  readTable_(table).forEach(function (r) {
    var k = null;
    if (table === 'Soggetti' || table === 'Servizi') k = 'n:' + lower_(r.nome);
    else if (table === 'Attivita') k = attKey_(r);
    else if (table === 'Pagamenti') k = payKey_(r);
    else if (table === 'Spese') k = speKey_(r);
    if (k) keys[k] = true;
  });
  return keys;
}
function attKey_(r) { return ['a', r.data, r.ora_inizio || '', num_(r.durata_min), r.cliente_id || '', r.servizio_id || '', lower_(r.descrizione)].join('|'); }
function payKey_(r) { return ['p', r.compenso_id, r.data, num_(r.importo).toFixed(2), lower_(r.metodo)].join('|'); }
function speKey_(r) { return ['s', r.data, lower_(r.descrizione), num_(r.importo_addebitato).toFixed(2), num_(r.costo_effettivo).toFixed(2)].join('|'); }

function logImport_(table, filename, modalita, n, inserted, esito) {
  var rec = { id: newId_('ImportLog'), data_ora: nowIso_(), tabella: table, file: String(filename || '').slice(0, 120), modalita: modalita,
    righe: n.righe, inserite: inserted, duplicate: n.duplicate, errori: n.errori, esito: esito };
  insertMany_('ImportLog', [rec]);
}

function pickErr_(arr) {
  for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].err) return arr[i].err;
  return '';
}

/** Converte una riga CSV in record. Restituisce {rec, key, extra, summary} oppure {error}. */
function convertRow_(table, o, env) {
  var ctx = env.ctx, res, rec;
  var stamp = function (r) { r.creato_il = nowIso_(); r.aggiornato_il = r.creato_il; return r; };
  if (table === 'Soggetti') {
    if (!o.nome) return { error: 'Campo obbligatorio: nome' };
    var cp = resolveRef_({ committente_predefinito: o.committente_predefinito, committente_predefinito_id: o.committente_predefinito_id }, 'committente_predefinito', 'Soggetti', env.idxSog, 'Committente predefinito');
    var ctxN = { settings: ctx.settings, exists: function (t, id) { return exists_(t, id) || !!(env.idxSog.pending && env.idxSog.pending[id]); } };
    res = normalizeRecord_('Soggetti', Object.assign({}, o, { committente_predefinito_id: cp.id || '' }), ctxN, {});
    if (cp.err) res.errors.push(cp.err);
    if (res.errors.length) return { error: res.errors.join(' · '), summary: o.nome };
    rec = res.rec; rec.id = o.__id || o.id || env.gen();
    return { rec: stamp(rec), key: 'n:' + lower_(o.nome), summary: o.nome };
  }
  if (table === 'Servizi') {
    var cp2 = resolveRef_({ committente_predefinito: o.committente_predefinito, committente_predefinito_id: o.committente_predefinito_id }, 'committente_predefinito', 'Soggetti', env.idxSog, 'Committente predefinito');
    var m = servizioDefaults_(Object.assign({}, o, { committente_predefinito_id: cp2.id || '' }), ctx);
    res = normalizeRecord_('Servizi', m, ctx, {});
    if (cp2.err) res.errors.push(cp2.err);
    if (res.errors.length) return { error: res.errors.join(' · '), summary: o.nome };
    rec = res.rec; rec.id = o.id || env.gen();
    return { rec: stamp(rec), key: 'n:' + lower_(rec.nome), summary: rec.nome + ' (' + rec.modalita_prezzo + ')' };
  }
  if (table === 'Attivita') {
    var cl = resolveRef_(o, 'cliente', 'Soggetti', env.idxSog, 'Cliente');
    var co = resolveRef_(o, 'committente', 'Soggetti', env.idxSog, 'Committente');
    var sv = resolveRef_(o, 'servizio', 'Servizi', env.idxSrv, 'Servizio');
    var op = resolveRef_(o, 'opportunita', 'Opportunita', env.idxOpp, 'Opportunità');
    var e1 = pickErr_([cl, co, sv, op]);
    if (e1) return { error: e1, summary: o.data + ' ' + (o.descrizione || '') };
    var input = { data: o.data, ora_inizio: o.ora_inizio, ora_fine: o.ora_fine, durata_min: o.durata_min, cliente_id: cl.id, committente_id: co.id,
      servizio_id: sv.id, opportunita_id: op.id, descrizione: o.descrizione, note: o.note, quantita: o.quantita, fatturabile: o.fatturabile, origine: 'importazione' };
    if (o.importo_compenso) { input.importo_compenso = o.importo_compenso; input.importo_manuale = true; }
    // la durata deve poter derivare dagli orari
    var p;
    try { p = prepareAttivita_(input, null, ctx); } catch (e) { return { error: e.message, summary: o.data + ' ' + (o.descrizione || '') }; }
    rec = p.rec; rec.id = o.id || env.gen(); stamp(rec);
    var srv = rec.servizio_id ? findById_('Servizi', rec.servizio_id) : null;
    var extra = {};
    if (p.importo !== null) {
      var c = newCompensoRecord_(rec, p.importo, srv, ctx);
      c.id = env.genC(); stamp(c);
      extra.Compensi = [c];
    }
    return { rec: rec, key: attKey_(rec), extra: extra, summary: rec.data + ' · ' + rec.durata_min + ' min' + (rec.descrizione ? ' · ' + rec.descrizione : '') + (p.importo !== null ? ' · ' + p.importo.toFixed(2).replace('.', ',') + ' €' : '') };
  }
  if (table === 'Pagamenti') {
    var compId = o.compenso_id;
    if (!compId && o.attivita_id) {
      var cc = readTable_('Compensi').filter(function (x) { return x.attivita_id === o.attivita_id; })[0];
      if (!cc) return { error: 'Nessun compenso collegato all\'attività ' + o.attivita_id + ': registra prima il compenso', summary: o.data };
      compId = cc.id;
    }
    var pg = resolveRef_({ pagatore: o.pagatore, pagatore_id: o.pagatore_id }, 'pagatore', 'Soggetti', env.idxSog, 'Pagatore');
    res = normalizeRecord_('Pagamenti', { compenso_id: compId, data: o.data, importo: o.importo, metodo: o.metodo, pagatore_id: pg.id, note: o.note }, ctx, {});
    if (pg.err) res.errors.push(pg.err);
    if (res.errors.length) return { error: res.errors.join(' · '), summary: o.data + ' ' + o.importo };
    rec = res.rec; rec.id = o.id || env.gen();
    return { rec: stamp(rec), key: payKey_(rec), summary: rec.data + ' · ' + rec.importo.toFixed(2).replace('.', ',') + ' € · ' + rec.metodo };
  }
  if (table === 'Spese') {
    var cm = resolveRef_(o, 'committente', 'Soggetti', env.idxSog, 'Committente');
    var op2 = resolveRef_(o, 'opportunita', 'Opportunita', env.idxOpp, 'Opportunità');
    var e2 = pickErr_([cm, op2]);
    if (e2) return { error: e2, summary: o.descrizione };
    var mm = spesaDefaults_(Object.assign({}, o, { committente_id: cm.id, opportunita_id: op2.id }), true, o);
    res = normalizeRecord_('Spese', mm, ctx, {});
    if (res.errors.length) return { error: res.errors.join(' · '), summary: o.descrizione };
    rec = res.rec; rec.id = o.id || env.gen();
    return { rec: stamp(rec), key: speKey_(rec), summary: rec.data + ' · ' + rec.descrizione };
  }
  return { error: 'Tabella non gestita' };
}

// ---------- backup JSON: validazione e ripristino (solo inserimento) ----------

function importJson_(text, filename, commit) {
  var b;
  try { b = JSON.parse(text); } catch (e) { throw new AppError('FILE', 'Il file non è un JSON valido.'); }
  if (!b || b.app !== 'freelance-tracker' || typeof b.tabelle !== 'object') throw new AppError('FILE', 'Il file non è un backup di Freelance Tracker.');
  if (Number(b.schema_version) > APP.SCHEMA_VERSION) throw new AppError('FILE', 'Backup creato con una versione più recente (schema ' + b.schema_version + '): aggiorna l\'app.');
  var ctxBase = { settings: readSettings_() };
  var errors = [], plan = {}, dup = {}, nuovi = {};
  var inBackup = {};
  BACKUP_TABLES.forEach(function (t) {
    inBackup[t] = {};
    (b.tabelle[t] || []).forEach(function (r) { if (r && r.id) inBackup[t][r.id] = true; });
  });
  var ctx = { settings: ctxBase.settings, exists: function (t, id) { return exists_(t, id) || !!(inBackup[t] && inBackup[t][id]); } };
  Object.keys(b.tabelle).forEach(function (t) { if (BACKUP_TABLES.indexOf(t) < 0) errors.push('Tabella non ripristinabile nel backup: ' + t); });
  BACKUP_TABLES.forEach(function (t) {
    var rows = b.tabelle[t] || [];
    if (!Array.isArray(rows)) { errors.push(t + ': formato non valido'); return; }
    var db = idMap_(t), seen = {};
    plan[t] = []; dup[t] = 0; nuovi[t] = 0;
    rows.forEach(function (r, i) {
      if (!r || !r.id) { errors.push(t + ' #' + (i + 1) + ': ID mancante'); return; }
      if (seen[r.id]) { errors.push(t + ' ' + r.id + ': ID ripetuto nel backup'); return; }
      seen[r.id] = true;
      if (db[r.id]) { dup[t]++; return; }
      var res = normalizeRecord_(t, r, ctx, { isUpdate: true });
      if (res.errors.length) { errors.push(t + ' ' + r.id + ': ' + res.errors.join(' · ')); return; }
      res.rec.id = r.id; res.rec.creato_il = r.creato_il || nowIso_(); res.rec.aggiornato_il = r.aggiornato_il || res.rec.creato_il;
      plan[t].push(res.rec); nuovi[t]++;
    });
  });
  var out = { filename: filename || '', schema_version: b.schema_version, esportato_il: b.esportato_il || '', nuovi: nuovi, duplicati: dup, errori: errors.slice(0, 100), n_errori: errors.length, commit: commit, esito: 'anteprima' };
  if (!commit) return out;
  if (errors.length) {
    out.esito = 'annullata'; out.messaggio = 'Ripristino annullato: il backup contiene ' + errors.length + ' errori. Non è stato scritto nulla.';
    logImport_('JSON', filename, 'ripristino', { righe: 0, duplicate: 0, errori: errors.length }, 0, 'annullata');
    return out;
  }
  var tot = 0;
  BACKUP_TABLES.forEach(function (t) { if (plan[t].length) { insertMany_(t, plan[t]); tot += plan[t].length; } });
  out.esito = 'completata'; out.inserite = tot; out.messaggio = tot + ' record ripristinati (i record già presenti non sono stati toccati).';
  var dupTot = 0; Object.keys(dup).forEach(function (k) { dupTot += dup[k]; });
  logImport_('JSON', filename, 'ripristino', { righe: tot + dupTot, duplicate: dupTot, errori: 0 }, tot, 'completata');
  return out;
}
