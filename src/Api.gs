/**
 * Api.gs — punto di ingresso (doGet) e dispatcher delle chiamate dal client.
 * Il client chiama sempre google.script.run.api(metodo, payload) e riceve una stringa JSON
 * {ok:true,data} oppure {ok:false,error:{code,message}}.
 */

function doGet(e) {
  checkAccess_();
  var t = HtmlService.createTemplateFromFile('Index');
  return t.evaluate()
    .setTitle('Freelance Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .addMetaTag('apple-mobile-web-app-capable', 'yes');
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/**
 * Controllo accessi aggiuntivo. La protezione principale è la distribuzione
 * «Esegui come: me» + «Chi ha accesso: solo io». Se imposti ALLOWED_EMAILS
 * (Script Properties, separate da virgola) solo quegli account possono usare l'app.
 */
function checkAccess_() {
  var owner = '', active = '';
  try { owner = Session.getEffectiveUser().getEmail(); } catch (e) { /* ignora */ }
  try { active = Session.getActiveUser().getEmail(); } catch (e2) { /* ignora */ }
  var allowed = (PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '')
    .split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
  if (owner) allowed.push(owner.toLowerCase());
  if (active && allowed.indexOf(active.toLowerCase()) < 0) throw new AppError('ACCESSO', 'Account non autorizzato.');
  return active || owner;
}

function api(method, payload) {
  try {
    checkAccess_();
    resetCache_();
    var fn = HANDLERS[method];
    if (!fn) throw new AppError('METODO', 'Metodo sconosciuto: ' + method);
    return JSON.stringify({ ok: true, data: fn(payload || {}) });
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e && e.stack || e);
    return JSON.stringify({ ok: false, error: { code: e.code || 'ERRORE', message: e.code ? e.message : 'Errore imprevisto: ' + (e && e.message), details: e.details || null } });
  }
}

function W_(fn) { return function (p) { return withLock_(function () { return fn(p); }); }; }

var HANDLERS = {
  bootstrap: function () { return bootstrap_(); },
  setup: W_(function () { return inizializzaDatabase(); }),
  list: function (p) { return list_(p.table, p.filters || {}); },
  get: function (p) { return get_(p.table, p.id); },
  save: W_(function (p) { return save_(p.table, p.record || {}); }),
  remove: W_(function (p) { return removeRecord_(p.table, p.id); }),
  bulkUpdate: W_(function (p) { return bulkUpdate_(p.table, p.ids, p.changes); }),
  bulkRemove: W_(function (p) { return bulkRemove_(p.table, p.ids); }),
  bulkIncasso: W_(function (p) { return bulkIncasso_(p); }),
  reportCompensi: function (p) { return reportCompensi_(p); },
  anticipoAlloca: W_(function (p) { return anticipoAlloca_(p); }),
  anticipoRilascia: W_(function (p) { return anticipoRilascia_(p.id); }),
  bulkFattura: W_(function (p) { return bulkFattura_(p); }),
  bulkAlloca: W_(function (p) { return bulkAlloca_(p); }),
  saveSettings: W_(function (p) { return saveSettings_(p.values || {}); }),
  dashboard: function (p) { return dashboard_(p.filters || {}); },
  report: function (p) { return report_(p.filters || {}, p.gran); },
  timerGet: function () { return timerState_(); },
  timerStart: W_(function (p) { return timerStart_(p); }),
  timerPause: W_(function (p) { return timerAction_('pause', p); }),
  timerResume: W_(function (p) { return timerAction_('resume', p); }),
  timerStop: W_(function (p) { return timerAction_('stop', p); }),
  timerDiscard: W_(function (p) { return timerAction_('discard', p); }),
  importSpecs: function () { return importSpecs_(); },
  importTemplate: function (p) { return importTemplate_(p.table, !!p.esempio); },
  importPreview: function (p) { return importCsv_(p.table, p.csv, p.filename, false, false); },
  importCommit: W_(function (p) { return importCsv_(p.table, p.csv, p.filename, true, !!p.strict); }),
  exportCsv: function (p) { return exportCsv_(p.table); },
  exportJson: function () { return exportJson_(); },
  backupToDrive: function () { return backupToDrive_(); },
  exportCsvDrive: function (p) { return exportCsvToDrive_(p.table); },
  jsonPreview: function (p) { return importJson_(p.text, p.filename, false); },
  jsonCommit: W_(function (p) { return importJson_(p.text, p.filename, true); }),
  // Pianificatore (Plan.gs)
  planIntroiti: function (p) { return planIntroiti_(p); },
  planSpese: function (p) { return planSpese_(p); },
  planReport: function (p) { return planReport_(p); },
  planSave: W_(function (p) { return planSave_(p); }),
  planSettings: W_(function (p) { return planSaveSettings_(p); }),
  planCategorie: function () { return planCategorie_(); },
  planCategoriaAdd: W_(function (p) { return planAddCategoria_(p.tipo, p.nome); }),
  planCategoriaRemove: W_(function (p) { return planRemoveCategoria_(p.tipo, p.nome); }),
  planImportSpecs: function () { return planImportSpecs_(); },
  planImportTemplate: function (p) { return planImportTemplate_(!!p.esempio); },
  planImportPreview: function (p) { return planImportSpese_(p.csv, p.filename, false, false); },
  planImportCommit: W_(function (p) { return planImportSpese_(p.csv, p.filename, true, !!p.strict); })
};

function bootstrap_() {
  var problems = checkStructure_();
  var info = { today: todayRome_(), email: '', ss_url: '', initialized: problems.length === 0, problems: problems };
  try { info.email = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail(); } catch (e) { /* ignora */ }
  try { info.ss_url = ss_().getUrl(); } catch (e2) { /* ignora */ }
  if (!info.initialized) return info;
  info.settings = readSettings_();
  info.soggetti = readTable_('Soggetti');
  info.servizi = readTable_('Servizi');
  info.opportunita = readTable_('Opportunita');
  info.timer = timerState_();
  return info;
}

// ---------- scrittura ----------

function save_(table, rec) {
  var out;
  switch (table) {
    case 'Soggetti': out = saveSoggetto_(rec); break;
    case 'Servizi': out = saveServizio_(rec); break;
    case 'Opportunita': out = saveOpportunita_(rec); break;
    case 'Attivita': out = saveAttivita_(rec); break;
    case 'Compensi': out = saveCompenso_(rec); break;
    case 'Documenti': out = saveDocumento_(rec); break;
    case 'Pagamenti': out = savePagamento_(rec); break;
    case 'Spese': out = saveSpesa_(rec); break;
    case 'Anticipi': out = saveAnticipo_(rec); break;
    default: throw new AppError('TABELLA', 'Scrittura non consentita su ' + table);
  }
  return out;
}

/** Valida l'elenco dei trattamenti fiscali (JSON). Restituisce il JSON normalizzato, o null con errori accodati. */
function validateRegimi_(text, errors) {
  var arr;
  try { arr = JSON.parse(text); } catch (e) { errors.push('Trattamenti fiscali: formato non valido'); return null; }
  if (!Array.isArray(arr) || !arr.length) { errors.push('Trattamenti fiscali: serve almeno una voce'); return null; }
  var seen = {}, out = [], n0 = errors.length;
  arr.forEach(function (r) {
    var nome = String((r && r.nome) || '').trim();
    if (!nome) { errors.push('Trattamenti fiscali: ogni voce ha bisogno di un nome'); return; }
    if (seen[lower_(nome)]) { errors.push('Trattamenti fiscali: nome ripetuto «' + nome + '»'); return; }
    seen[lower_(nome)] = true;
    var acc = isBlank_(r.accantonamento_pct) ? 0 : toNumber_(r.accantonamento_pct);
    var rit = (r.ritenuta_pct === null || r.ritenuta_pct === undefined || r.ritenuta_pct === '') ? null : toNumber_(r.ritenuta_pct);
    if (acc === null || isNaN(acc) || acc < 0 || acc > 100) errors.push('«' + nome + '»: accantonamento tra 0 e 100');
    if (rit !== null && (isNaN(rit) || rit < 0 || rit > 100)) errors.push('«' + nome + '»: ritenuta tra 0 e 100');
    out.push({ nome: nome, fattura: r.fattura === 'no' ? 'no' : 'si', accantonamento_pct: acc, ritenuta_pct: rit });
  });
  if (errors.length > n0) return null;
  // le voci usate non possono sparire né essere rinominate
  var used = {};
  ['Servizi', 'Attivita', 'Compensi'].forEach(function (t) { readTable_(t).forEach(function (x) { if (x.trattamento_fiscale) used[x.trattamento_fiscale] = true; }); });
  Object.keys(used).forEach(function (u) { if (!seen[lower_(u)]) errors.push('Il trattamento «' + u + '» è in uso: non si può eliminare né rinominare finché è assegnato a servizi, attività o compensi'); });
  return errors.length > n0 ? null : JSON.stringify(out);
}

/** Colori delle categorie: oggetto {categoria: '#rrggbb'}. */
function validateColors_(text, errors) {
  var o;
  try { o = JSON.parse(text); } catch (e) { errors.push('Colori delle categorie: formato non valido'); return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) { errors.push('Colori delle categorie: formato non valido'); return null; }
  var out = {}, bad = false;
  Object.keys(o).forEach(function (k) { if (/^#[0-9a-fA-F]{6}$/.test(String(o[k]))) out[k] = String(o[k]).toLowerCase(); else bad = true; });
  if (bad) { errors.push('Colori delle categorie: ogni colore deve essere del tipo #rrggbb'); return null; }
  return JSON.stringify(out);
}

function saveSettings_(values) {
  var sh = sheet_(SETTINGS_SHEET), lr = sh.getLastRow();
  var cur = lr >= 2 ? sh.getRange(2, 1, lr - 1, 3).getValues() : [];
  var errors = [], def = {};
  DEFAULT_SETTINGS.forEach(function (d) { def[d[0]] = d; });
  Object.keys(values).forEach(function (k) {
    var d = def[k];
    if (!d || k === 'schema_version') return;
    var v = String(values[k] === null || values[k] === undefined ? '' : values[k]).trim();
    if (d[3] === 'pct') { var n = toNumber_(v); if (n === null || isNaN(n) || n < 0 || n > 100) errors.push(k + ': percentuale tra 0 e 100'); else v = String(n); }
    if (d[3] === 'int' || d[3] === 'int0') { var i = toNumber_(v); if (i === null || isNaN(i) || i < (d[3] === 'int' ? 1 : 0)) errors.push(k + ': numero intero non valido'); else v = String(Math.round(i)); }
    if (d[3] === 'list' && !v) errors.push(k + ': l\'elenco non può essere vuoto');
    if (d[3] === 'regimi') { var rg = validateRegimi_(v, errors); if (rg) v = rg; }
    if (d[3] === 'colors') { var cl = validateColors_(v, errors); if (cl) v = cl; }
    values[k] = v;
  });
  failIf_(errors);
  Object.keys(values).forEach(function (k) {
    if (!def[k] || k === 'schema_version') return;
    var found = false;
    for (var i = 0; i < cur.length; i++) {
      if (cur[i][0] === k) { sh.getRange(i + 2, 2).setValue(values[k]); found = true; break; }
    }
    if (!found) { growSheet_(sh, sh.getLastRow() + 1); sh.getRange(sh.getLastRow() + 1, 1, 1, 3).setValues([[k, values[k], def[k][2]]]); }
  });
  return readSettings_();
}

// ---------- lettura ----------

function matchQ_(q, fields) {
  if (!q) return true;
  q = lower_(q);
  return fields.some(function (f) { return lower_(f).indexOf(q) >= 0; });
}

function sortDesc_(arr, keyFn) {
  return arr.sort(function (a, b) { var x = keyFn(a), y = keyFn(b); return x < y ? 1 : (x > y ? -1 : 0); });
}

var LIST_LIMIT = 600;

/** Compensi (con vista calcolata _v) che rispettano i filtri della lista. */
function compensiFiltrati_(f) {
  var d2 = allData_(), ctx2 = buildCtx_(d2, readSettings_());
  return d2.compensi.map(function (c) { return Object.assign({}, c, { _v: compensoView_(c, ctx2) }); }).filter(function (c) {
    return inRange_(c.data_maturazione, f.from, f.to) &&
      (!f.committente_id || c.committente_id === f.committente_id) && (!f.cliente_id || c._v.cliente_id === f.cliente_id) &&
      (!f.servizio_id || c._v.servizio_id === f.servizio_id) && (!f.opportunita_id || c._v.opportunita_id === f.opportunita_id) &&
      (!f.stato_incasso || c._v.stato_incasso === f.stato_incasso) && (!f.stage || c._v.stage === f.stage) && (!f.stato_documento || c._v.stato_documento === f.stato_documento) &&
      (!f.stato_compenso || c.stato_compenso === f.stato_compenso) && matchQ_(f.q, [c.descrizione, c.note]);
  });
}

function list_(table, f) {
  var rows;
  switch (table) {
    case 'Attivita': {
      var data = allData_(), ctx = buildCtx_(data, readSettings_());
      var compByAtt = {};
      data.compensi.forEach(function (c) { if (c.attivita_id) compByAtt[c.attivita_id] = c; });
      rows = data.attivita.filter(function (a) {
        return inRange_(a.data, f.from, f.to) &&
          (!f.cliente_id || a.cliente_id === f.cliente_id) && (!f.committente_id || a.committente_id === f.committente_id) &&
          (!f.servizio_id || a.servizio_id === f.servizio_id) && (!f.opportunita_id || a.opportunita_id === f.opportunita_id) &&
          (!f.fatturabile || a.fatturabile === f.fatturabile) && (!f.origine || a.origine === f.origine) &&
          matchQ_(f.q, [a.descrizione, a.note]);
      });
      sortDesc_(rows, function (a) { return a.data + ' ' + (a.ora_inizio || '') + ' ' + a.creato_il; });
      var trunc = rows.length > LIST_LIMIT;
      rows = rows.slice(0, LIST_LIMIT).map(function (a) { return Object.assign({}, a, { _d: attivitaDerived_(a, compByAtt, ctx) }); });
      return { rows: rows, troncato: trunc };
    }
    case 'Compensi': {
      rows = compensiFiltrati_(f);
      sortDesc_(rows, function (c) { return c.data_maturazione + c.creato_il; });
      return { rows: rows.slice(0, LIST_LIMIT), troncato: rows.length > LIST_LIMIT };
    }
    case 'Spese': {
      rows = readTable_('Spese').filter(function (s) {
        return inRange_(s.data, f.from, f.to) && (!f.committente_id || s.committente_id === f.committente_id) &&
          (!f.opportunita_id || s.opportunita_id === f.opportunita_id) && (!f.attivita_id || s.attivita_id === f.attivita_id) &&
          (!f.stato_riconoscimento || s.stato_riconoscimento === f.stato_riconoscimento) && matchQ_(f.q, [s.descrizione, s.note, s.categoria]);
      });
      sortDesc_(rows, function (s) { return s.data + s.creato_il; });
      return { rows: rows.slice(0, LIST_LIMIT), troncato: rows.length > LIST_LIMIT };
    }
    case 'Soggetti': case 'Servizi': case 'Opportunita': {
      rows = readTable_(table).filter(function (r) {
        return (!f.attivo || r.attivo === f.attivo) && (!f.stato || r.stato === f.stato) && matchQ_(f.q, [r.nome, r.codice, r.email, r.note, r.categoria]);
      });
      rows.sort(function (a, b) { return lower_(a.nome) < lower_(b.nome) ? -1 : 1; });
      if (table === 'Opportunita') sortDesc_(rows, function (r) { return r.data_apertura; });
      return { rows: rows };
    }
    case 'Anticipi': {
      var d3 = allData_(), ctx3 = buildCtx_(d3, readSettings_());
      rows = d3.anticipi.filter(function (a) { return inRange_(a.data, f.from, f.to) && (!f.committente_id || a.committente_id === f.committente_id) && (!f.cliente_id || a.cliente_id === f.cliente_id); })
        .map(function (a) { return Object.assign({}, a, { _u: anticipoView_(a, ctx3) }); });
      if (f.aperti) rows = rows.filter(function (a) { return a._u.residuo > 0; });
      return { rows: sortDesc_(rows, function (a) { return a.data + a.creato_il; }) };
    }
    case 'ImportLog': {
      rows = sortDesc_(readTable_('ImportLog').slice(), function (r) { return r.data_ora; }).slice(0, 15);
      return { rows: rows };
    }
    default: throw new AppError('TABELLA', 'Lista non disponibile per ' + table);
  }
}

function get_(table, id) {
  var rec = findById_(table, id);
  if (!rec) throw new AppError('NON_TROVATO', 'Record non trovato');
  var data = allData_(), settings = readSettings_(), ctx = buildCtx_(data, settings);
  if (table === 'Compensi') {
    return { record: rec, _v: compensoView_(rec, ctx),
      documenti: data.documenti.filter(function (d) { return d.compenso_id === id; }).sort(function (a, b) { return a.data < b.data ? 1 : -1; }),
      pagamenti: data.pagamenti.filter(function (p) { return p.compenso_id === id; }).sort(function (a, b) { return a.data < b.data ? 1 : -1; }) };
  }
  if (table === 'Opportunita') {
    return { record: rec, riepilogo: opportunitaSummary_(rec, data, settings),
      attivita: sortDesc_(data.attivita.filter(function (a) { return a.opportunita_id === id; }), function (a) { return a.data; }),
      spese: sortDesc_(data.spese.filter(function (s) { return s.opportunita_id === id || (ctx.attById[s.attivita_id] && ctx.attById[s.attivita_id].opportunita_id === id); }), function (s) { return s.data; }),
      compensi: data.compensi.filter(function (c) { return compensoView_(c, ctx).opportunita_id === id; }).map(function (c) { return Object.assign({}, c, { _v: compensoView_(c, ctx) }); }) };
  }
  if (table === 'Anticipi') {
    var an = rec, pays = data.pagamenti.filter(function (p) { return p.anticipo_id === id; });
    return { record: rec, _u: anticipoView_(an, ctx),
      assegnazioni: pays.map(function (p) { var c = ctx.attById[(findById_('Compensi', p.compenso_id) || {}).attivita_id]; var cc = findById_('Compensi', p.compenso_id) || {}; return { pagamento_id: p.id, compenso_id: p.compenso_id, importo: p.importo, data: p.data, descrizione: cc.descrizione || '', data_compenso: cc.data_maturazione || '' }; }) };
  }
  if (table === 'Attivita') {
    var compByAtt = {};
    data.compensi.forEach(function (c) { if (c.attivita_id) compByAtt[c.attivita_id] = c; });
    return { record: rec, _d: attivitaDerived_(rec, compByAtt, ctx), spese: data.spese.filter(function (s) { return s.attivita_id === id; }) };
  }
  return { record: rec };
}

// ---------- dashboard e report ----------

function normFilters_(f, today) {
  var r = periodRange_(f.periodo || 'mese', today, { from: normDate_(f.from) || '', to: normDate_(f.to) || '' });
  return { from: r.from, to: r.to, cliente_id: f.cliente_id || '', committente_id: f.committente_id || '',
    servizio_id: f.servizio_id || '', opportunita_id: f.opportunita_id || '', categoria: f.categoria || '' };
}

function dashboard_(raw) {
  var today = todayRome_(), data = allData_(), settings = readSettings_();
  var f = normFilters_(raw, today);
  var ent = { cliente_id: f.cliente_id, committente_id: f.committente_id, servizio_id: f.servizio_id, opportunita_id: f.opportunita_id, categoria: f.categoria };
  var rep = buildReport_(data, settings, f, today, raw.gran);
  var wk = periodRange_('settimana', today), mo = periodRange_('mese', today);
  var ore = {
    oggi: minutesIn_(data, settings, ent, today, today),
    settimana: minutesIn_(data, settings, ent, wk.from, wk.to),
    mese: minutesIn_(data, settings, ent, mo.from, mo.to)
  };
  // serie fisse: ultime 8 settimane e ultimi 6 mesi (rispettano i filtri di entità)
  var w0 = addDays_(wk.from, -7 * 7);
  var m0 = (function () { var d = new Date(parseYmd_(monthStart_(today))); return fmtYmd_(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 5, 1)); })();
  var serieW = buildReport_(data, settings, Object.assign({}, ent, { from: w0, to: wk.to }), today, 'settimana').serie;
  var serieM = buildReport_(data, settings, Object.assign({}, ent, { from: m0, to: mo.to }), today, 'mese').serie;
  var ctx = buildCtx_(data, settings), compByAtt = {};
  data.compensi.forEach(function (c) { if (c.attivita_id) compByAtt[c.attivita_id] = c; });
  var recenti = data.attivita.filter(function (a) { return matchF_(ent, { cliente_id: a.cliente_id, committente_id: a.committente_id, servizio_id: a.servizio_id, opportunita_id: a.opportunita_id, categoria: catOf_(a.servizio_id, a.categoria, ctx) }); });
  sortDesc_(recenti, function (a) { return a.data + ' ' + (a.ora_inizio || '') + ' ' + a.creato_il; });
  recenti = recenti.slice(0, 8).map(function (a) { return Object.assign({}, a, { _d: attivitaDerived_(a, compByAtt, ctx) }); });
  return { filtri: f, ore: ore, report: rep, serie_settimane: serieW, serie_mesi: serieM, recenti: recenti, timer: timerState_(), today: today };
}

function report_(raw, gran) {
  var today = todayRome_();
  var f = normFilters_(raw, today);
  return buildReport_(allData_(), readSettings_(), f, today, gran || undefined);
}
