/**
 * Setup.gs — creazione/verifica idempotente del database.
 *
 * Si può lanciare dall'editor di Apps Script (funzione «inizializzaDatabase») oppure
 * dall'app (Importazione ed esportazione → Inizializza / verifica database).
 * Non cancella né duplica nulla: crea i fogli mancanti, aggiunge le colonne mancanti
 * e inserisce solo le impostazioni assenti.
 */

function inizializzaDatabase() {
  var log = [];
  var ss;
  try { ss = SpreadsheetApp.openById(spreadsheetId_()); __ss = ss; }
  catch (e) {
    ss = SpreadsheetApp.create('DB Freelance');
    PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
    __ss = ss;
    log.push('Il foglio configurato non era accessibile: ne ho creato uno nuovo («DB Freelance») e salvato l\'ID in Script Properties.');
  }
  resetCache_();

  // 1. Impostazioni
  var sh = ss.getSheetByName(SETTINGS_SHEET);
  if (!sh) { sh = ss.insertSheet(SETTINGS_SHEET); log.push('Creato foglio «' + SETTINGS_SHEET + '»'); }
  ensureCols_(sh, 3);
  if (sh.getLastColumn() === 0) sh.getRange(1, 1, 1, 3).setValues([SETTINGS_HEADERS]);
  styleHeader_(sh, 3);
  var existing = {};
  var lr = sh.getLastRow();
  if (lr >= 2) sh.getRange(2, 1, lr - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
  var toAdd = DEFAULT_SETTINGS.filter(function (d) { return !existing[d[0]]; }).map(function (d) { return [d[0], d[1], d[2]]; });
  if (toAdd.length) {
    var start = sh.getLastRow() + 1;
    growSheet_(sh, start + toAdd.length - 1);
    sh.getRange(start, 1, toAdd.length, 1).setNumberFormat('@');
    sh.getRange(start, 2, toAdd.length, 1).setNumberFormat('@');
    sh.getRange(start, 1, toAdd.length, 3).setValues(toAdd);
    log.push('Impostazioni predefinite aggiunte: ' + toAdd.length);
  }
  sh.setColumnWidth(1, 220); sh.setColumnWidth(2, 360); sh.setColumnWidth(3, 520);

  // 2. Tabelle
  TABLE_ORDER.forEach(function (t) {
    var def = TABLES[t];
    var s = ss.getSheetByName(t);
    var fresh = !s;
    if (!s) { s = ss.insertSheet(t); log.push('Creato foglio «' + t + '»'); }
    var hd = s.getLastColumn() ? headers_(s) : [];
    if (!hd.length || hd.every(function (h) { return h === ''; })) {
      hd = def.cols.map(function (c) { return c.n; });
      ensureCols_(s, hd.length);
      s.getRange(1, 1, 1, hd.length).setValues([hd]);
      fresh = true;
    } else {
      var missing = def.cols.map(function (c) { return c.n; }).filter(function (n) { return hd.indexOf(n) < 0; });
      if (missing.length) {
        ensureCols_(s, hd.length + missing.length);
        s.getRange(1, hd.length + 1, 1, missing.length).setValues([missing]);
        hd = hd.concat(missing);
        log.push('Foglio «' + t + '»: aggiunte colonne ' + missing.join(', '));
      }
    }
    styleHeader_(s, hd.length);
    formatColumns_(s, t, hd, fresh);
  });

  // 3. Riepilogo con formule
  buildSummarySheet_(ss, log);

  // 3b. Migrazioni dati (idempotenti)
  migrateData_(ss, log);

  // 4. Rimuove il foglio vuoto predefinito, se presente e davvero vuoto
  ['Foglio1', 'Sheet1'].forEach(function (n) {
    var d = ss.getSheetByName(n);
    if (d && ss.getSheets().length > 1 && d.getLastRow() <= 1 && d.getLastColumn() <= 1 && String(d.getRange(1, 1).getValue()) === '') {
      ss.deleteSheet(d); log.push('Rimosso il foglio vuoto «' + n + '»');
    }
  });

  resetCache_();
  var problems = checkStructure_();
  return {
    ok: problems.length === 0,
    url: ss.getUrl(), id: ss.getId(), nome: ss.getName(),
    log: log.length ? log : ['Il database era già a posto: nessuna modifica necessaria.'],
    problemi: problems,
    messaggio: problems.length ? 'Struttura incompleta: ' + problems.join('; ') : 'Database pronto. Fogli: ' + ['Impostazioni'].concat(TABLE_ORDER).join(', ') + '.'
  };
}

/** I fogli nuovi hanno 26 colonne: le allarga se lo schema ne richiede di più. */
function ensureCols_(sh, n) {
  var mc = sh.getMaxColumns();
  if (n > mc) sh.insertColumnsAfter(mc, n - mc);
}

/** Migrazioni idempotenti: categoria di spesa «carburante» → «energia». */
function migrateData_(ss, log) {
  var st = ss.getSheetByName(SETTINGS_SHEET), lr = st.getLastRow();
  if (lr >= 2) {
    var rows = st.getRange(2, 1, lr - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i][0] !== 'categorie_spesa') continue;
      var list = String(rows[i][1]).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      var has = list.some(function (x) { return lower_(x) === 'carburante'; });
      if (has) {
        var next = [];
        list.forEach(function (x) { if (lower_(x) === 'carburante') { if (!list.some(function (y) { return lower_(y) === 'energia'; })) next.push('energia'); } else next.push(x); });
        st.getRange(i + 2, 2).setValue(next.join(','));
        log.push('Categoria di spesa «carburante» sostituita con «energia»');
      }
    }
  }
  resetCache_();
  var n = 0;
  readTable_('Spese').forEach(function (s) { if (lower_(s.categoria) === 'carburante') { s.categoria = 'energia'; updateRecord_('Spese', s); n++; } });
  if (n) log.push('Spese con categoria «carburante» aggiornate a «energia»: ' + n);
}

function styleHeader_(sh, n) {
  var r = sh.getRange(1, 1, 1, n);
  r.setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

function formatColumns_(sh, table, hd, setWidths) {
  var rows = Math.max(sh.getMaxRows() - 1, 1);
  // formati: colonne contigue con lo stesso formato vengono applicate con una sola chiamata
  var fmts = hd.map(function (h) {
    var c = colDef_(table, h);
    if (!c) return null;
    if (c.t === 'num') return c.fmt === 'money' ? '#,##0.00' : '0.######';
    if (c.t === 'int') return '0';
    return '@'; // testo/date/ora/ID restano testo (nessuna conversione automatica)
  });
  var i = 0;
  while (i < fmts.length) {
    var j = i;
    while (j + 1 < fmts.length && fmts[j + 1] === fmts[i]) j++;
    if (fmts[i]) sh.getRange(2, i + 1, rows, j - i + 1).setNumberFormat(fmts[i]);
    i = j + 1;
  }
  hd.forEach(function (h, k) {
    var c = colDef_(table, h);
    if (!c) return;
    if (c.t === 'enum' && c.en) {
      var rule = SpreadsheetApp.newDataValidation().requireValueInList(c.en, true).setAllowInvalid(false).build();
      sh.getRange(2, k + 1, rows, 1).setDataValidation(rule);
    }
    if (setWidths) sh.setColumnWidth(k + 1, c.n === 'id' ? 110 : (c.n === 'descrizione' || c.n === 'note' ? 260 : 130));
  });
}

function buildSummarySheet_(ss, log) {
  var name = 'Riepilogo';
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); log.push('Creato foglio «Riepilogo» (formule)'); }
  function L(table, col) { // riferimento colonna intera dalla riga 2
    var i = TABLES[table].cols.map(function (c) { return c.n; }).indexOf(col) + 1;
    var l = colLetter_(i);
    return table + '!' + l + '2:' + l;
  }
  var rows = [
    ['Riepilogo (formule automatiche, sola lettura — l\'app mostra gli stessi dati con filtri)', '', ''],
    ['Voce', 'Valore', 'Nota'],
    ['Attività registrate', '=IFERROR(COUNTA(' + L('Attivita', 'id') + '),0)', ''],
    ['Ore effettive totali', '=IFERROR(SUM(' + L('Attivita', 'durata_min') + ')/60,0)', 'Somma delle durate effettive'],
    ['Compensi maturati (lordo)', '=IFERROR(SUMIFS(' + L('Compensi', 'importo_lordo') + ',' + L('Compensi', 'stato_compenso') + ',"maturato"),0)', 'Solo stato «maturato»'],
    ['Compensi previsti (lordo)', '=IFERROR(SUMIFS(' + L('Compensi', 'importo_lordo') + ',' + L('Compensi', 'stato_compenso') + ',"previsto"),0)', ''],
    ['Documentato (documenti emessi)', '=IFERROR(SUMIFS(' + L('Documenti', 'importo') + ',' + L('Documenti', 'stato') + ',"emesso"),0)', 'Fatture/ricevute con stato «emesso»'],
    ['Incassato (tutti i pagamenti)', '=IFERROR(SUM(' + L('Pagamenti', 'importo') + '),0)', ''],
    ['Spese: costo effettivo inserito', '=IFERROR(SUM(' + L('Spese', 'costo_effettivo') + '),0)', 'Solo dove compilato'],
    ['Spese: importo addebitato', '=IFERROR(SUM(' + L('Spese', 'importo_addebitato') + '),0)', ''],
    ['Spese: importo riconosciuto', '=IFERROR(SUM(' + L('Spese', 'importo_riconosciuto') + '),0)', '']
  ];
  sh.getRange(1, 1, rows.length, 3).setValues(rows.map(function (r) { return r.map(function (x) { return typeof x === 'string' && x.charAt(0) === '=' ? '' : x; }); }));
  rows.forEach(function (r, i) { if (typeof r[1] === 'string' && r[1].charAt(0) === '=') sh.getRange(i + 1, 2).setFormula(r[1]); });
  sh.getRange(1, 1).setFontWeight('bold');
  sh.getRange(2, 1, 1, 3).setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
  sh.getRange(3, 2, rows.length - 2, 1).setNumberFormat('#,##0.00');
  sh.setColumnWidth(1, 300); sh.setColumnWidth(2, 140); sh.setColumnWidth(3, 320);
}
