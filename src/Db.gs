/**
 * Db.gs — accesso a Google Sheets: lettura/scrittura per intestazione (mai per posizione),
 * ID stabili, cache per richiesta e LockService.
 */

var DEFAULT_SPREADSHEET_ID = '1SVqeZcN5mjpUhGZw9hK2iJZ-_hMTgTZJJsaYlBU5g5s';

var __cache = {};
var __ss = null;

function resetCache_(table) {
  if (table) { delete __cache[table]; delete __cache['id:' + table]; } else __cache = {};
}

function spreadsheetId_() {
  var p = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return p || DEFAULT_SPREADSHEET_ID;
}

function ss_() {
  if (!__ss) {
    try { __ss = SpreadsheetApp.openById(spreadsheetId_()); }
    catch (e) {
      throw new AppError('DB_ACCESSO', 'Impossibile aprire il Google Sheet database. Controlla l\'ID in Script Properties (SPREADSHEET_ID) e le autorizzazioni. (' + e.message + ')');
    }
  }
  return __ss;
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new AppError('DB_NON_INIZIALIZZATO', 'Database non inizializzato: manca il foglio «' + name + '». Vai in Importazione ed esportazione → Inizializza database.');
  return sh;
}

function headers_(sh) {
  var lc = sh.getLastColumn();
  return lc ? sh.getRange(1, 1, 1, lc).getValues()[0].map(String) : [];
}

function nowIso_() { return new Date().toISOString(); }

function todayRome_() { return Utilities.formatDate(new Date(), APP.TZ, 'yyyy-MM-dd'); }

function cellOut_(c, v) {
  if (v instanceof Date) {
    if (c && c.t === 'time') return Utilities.formatDate(v, APP.TZ, 'HH:mm');
    if (c && c.t === 'datetime') return v.toISOString();
    return Utilities.formatDate(v, APP.TZ, 'yyyy-MM-dd');
  }
  if (v === null || v === undefined) return '';
  if (c && (c.t === 'num' || c.t === 'int')) {
    if (v === '') return '';
    var n = toNumber_(v);
    return (n === null || isNaN(n)) ? '' : n;
  }
  if (typeof v === 'number') return String(v);
  return v;
}

/** Legge una tabella come array di oggetti (cache per richiesta). */
function readTable_(table) {
  if (__cache[table]) return __cache[table];
  var sh = sheet_(table), def = tableDef_(table);
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  var out = [];
  if (lr >= 2 && lc >= 1) {
    var values = sh.getRange(1, 1, lr, lc).getValues();
    var hd = values[0].map(String);
    var cols = hd.map(function (h) { return colDef_(table, h); });
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      if (row.every(function (x) { return x === '' || x === null; })) continue;
      var o = {};
      for (var c = 0; c < hd.length; c++) o[hd[c]] = cellOut_(cols[c], row[c]);
      if (o.id === '' ) continue;
      out.push(o);
    }
  }
  __cache[table] = out;
  return out;
}

function idMap_(table) {
  var k = 'id:' + table;
  if (__cache[k]) return __cache[k];
  var m = {};
  readTable_(table).forEach(function (r) { m[r.id] = r; });
  __cache[k] = m;
  return m;
}

function findById_(table, id) { return idMap_(table)[id] || null; }

function exists_(table, id) { return !!findById_(table, id); }

function newId_(table) {
  return makeId_(tableDef_(table).prefix, idMap_(table), function () { return Utilities.getUuid().replace(/-/g, '').slice(0, 8); });
}

function growSheet_(sh, needRows) {
  var max = sh.getMaxRows();
  if (needRows > max) sh.insertRowsAfter(max, needRows - max);
}

function cellIn_(v) { return (v === null || v === undefined) ? '' : v; }

function insertMany_(table, recs) {
  if (!recs.length) return;
  var sh = sheet_(table), hd = headers_(sh);
  var rows = recs.map(function (r) { return hd.map(function (h) { return cellIn_(r[h]); }); });
  var start = sh.getLastRow() + 1;
  growSheet_(sh, start + rows.length - 1);
  sh.getRange(start, 1, rows.length, hd.length).setValues(rows);
  resetCache_(table);
}

function updateRecord_(table, rec) {
  var sh = sheet_(table), hd = headers_(sh);
  var lr = sh.getLastRow();
  var idCol = hd.indexOf('id');
  var ids = sh.getRange(1, idCol + 1, lr, 1).getValues();
  var rowIdx = -1;
  for (var i = 1; i < ids.length; i++) if (String(ids[i][0]) === rec.id) { rowIdx = i + 1; break; }
  if (rowIdx < 0) throw new AppError('NON_TROVATO', 'Record non trovato: ' + rec.id);
  var existing = sh.getRange(rowIdx, 1, 1, hd.length).getValues()[0];
  var row = hd.map(function (h, k) { return rec[h] !== undefined ? cellIn_(rec[h]) : existing[k]; });
  sh.getRange(rowIdx, 1, 1, hd.length).setValues([row]);
  resetCache_(table);
}

function deleteRecord_(table, id) {
  var sh = sheet_(table), hd = headers_(sh);
  var lr = sh.getLastRow();
  var ids = sh.getRange(1, hd.indexOf('id') + 1, lr, 1).getValues();
  for (var i = 1; i < ids.length; i++) {
    if (String(ids[i][0]) === id) { sh.deleteRow(i + 1); resetCache_(table); return true; }
  }
  return false;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); }
  catch (e) { throw new AppError('OCCUPATO', 'Il database è occupato da un\'altra operazione. Riprova tra qualche secondo.'); }
  try { resetCache_(); return fn(); }
  finally { try { lock.releaseLock(); } catch (e2) { /* ignora */ } }
}

// ---------- impostazioni ----------

function readSettings_() {
  var sh = sheet_(SETTINGS_SHEET), lr = sh.getLastRow();
  var s = {};
  DEFAULT_SETTINGS.forEach(function (d) { s[d[0]] = d[1]; });
  if (lr >= 2) {
    sh.getRange(2, 1, lr - 1, 2).getValues().forEach(function (r) {
      if (r[0] !== '') s[String(r[0])] = (r[1] === null || r[1] === undefined) ? '' : String(r[1]);
    });
  }
  return s;
}

function settingsCtx_() {
  return { settings: readSettings_(), exists: exists_ };
}

function checkStructure_() {
  var problems = [];
  var ss;
  try { ss = ss_(); } catch (e) { return [e.message]; }
  var names = {};
  ss.getSheets().forEach(function (s) { names[s.getName()] = s; });
  if (!names[SETTINGS_SHEET]) problems.push('Manca il foglio «' + SETTINGS_SHEET + '»');
  TABLE_ORDER.forEach(function (t) {
    if (!names[t]) { problems.push('Manca il foglio «' + t + '»'); return; }
    var hd = headers_(names[t]);
    var missing = TABLES[t].cols.map(function (c) { return c.n; }).filter(function (n) { return hd.indexOf(n) < 0; });
    if (missing.length) problems.push('Foglio «' + t + '»: colonne mancanti ' + missing.join(', '));
  });
  return problems;
}
