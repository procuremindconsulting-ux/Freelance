/**
 * Core.gs — funzioni PURE (nessuna dipendenza da servizi Google).
 * Sono testabili in Node (vedi test/run.js).
 */

var APP = {
  NAME: 'Freelance Tracker',
  SCHEMA_VERSION: 1,
  TZ: 'Europe/Rome'
};

class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

// ---------- utilità base ----------

function isBlank_(v) { return v === null || v === undefined || v === ''; }

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

/** Numero da stringa italiana/inglese. null = vuoto, NaN = non valido. */
function toNumber_(v) {
  if (isBlank_(v)) return null;
  if (typeof v === 'number') return isFinite(v) ? v : NaN;
  var s = String(v).trim().replace(/[\s€]/g, '');
  if (!s) return null;
  if (!/^[+-]?[\d.,]+$/.test(s)) return NaN;
  var lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) {
    if (lc > ld) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lc > -1) {
    if ((s.match(/,/g) || []).length > 1) s = s.replace(/,/g, '');
    else s = s.replace(',', '.');
  } else if (ld > -1 && (s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, '');
  }
  var n = Number(s);
  return isFinite(n) ? n : NaN;
}

function round2_(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

function num_(v) { var n = toNumber_(v); return (n === null || isNaN(n)) ? 0 : n; }

function lower_(v) { return String(v === null || v === undefined ? '' : v).trim().toLowerCase(); }

// ---------- date e orari ----------

function parseYmd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
}

function fmtYmd_(ms) {
  var d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

function addDays_(s, n) { return fmtYmd_(parseYmd_(s) + n * 86400000); }

function weekStart_(s) {
  var d = new Date(parseYmd_(s));
  return addDays_(s, -((d.getUTCDay() + 6) % 7));
}

function monthStart_(s) { return s.slice(0, 7) + '-01'; }

function monthEnd_(s) {
  var d = new Date(parseYmd_(monthStart_(s)));
  return fmtYmd_(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

function daysBetween_(a, b) { return Math.round((parseYmd_(b) - parseYmd_(a)) / 86400000); }

/** Normalizza una data in yyyy-mm-dd. Restituisce '' se vuota, null se non valida. */
function normDate_(v) {
  if (isBlank_(v)) return '';
  var s = String(v).trim(), y, m, d, r;
  if ((r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s))) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3]; }
  else return null;
  var ms = Date.UTC(y, m - 1, d);
  var dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return fmtYmd_(ms);
}

/** Normalizza un orario in HH:MM. '' se vuoto, null se non valido. */
function normTime_(v) {
  if (isBlank_(v)) return '';
  var r = /^(\d{1,2})[:.](\d{2})(?::\d{2})?$/.exec(String(v).trim());
  if (!r) return null;
  var h = +r[1], m = +r[2];
  if (h > 23 || m > 59) return null;
  return pad2_(h) + ':' + pad2_(m);
}

/** Minuti tra due orari HH:MM (gestisce il passaggio di mezzanotte). */
function minutesBetween_(start, end) {
  var a = normTime_(start), b = normTime_(end);
  if (!a || !b) return null;
  var ma = +a.slice(0, 2) * 60 + +a.slice(3), mb = +b.slice(0, 2) * 60 + +b.slice(3);
  var d = mb - ma;
  if (d < 0) d += 1440;
  return d;
}

/** Intervallo di date per un preset. */
function periodRange_(preset, today, custom) {
  switch (preset) {
    case 'oggi': return { from: today, to: today };
    case 'settimana': { var w = weekStart_(today); return { from: w, to: addDays_(w, 6) }; }
    case 'mese': return { from: monthStart_(today), to: monthEnd_(today) };
    case 'anno': return { from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
    case 'tutto': return { from: '', to: '' };
    case 'custom': return { from: (custom && custom.from) || '', to: (custom && custom.to) || '' };
    default: return { from: monthStart_(today), to: monthEnd_(today) };
  }
}

function inRange_(d, from, to) {
  if (!d) return !from && !to;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

// ---------- tempo fatturabile e compensi ----------

/** ceil(min/step)*step; durata 0 -> 0; step<=0 -> nessun arrotondamento. */
function roundBillable_(min, step) {
  min = Number(min) || 0; step = Number(step) || 0;
  if (min <= 0) return 0;
  if (step <= 0) return min;
  return Math.ceil(min / step) * step;
}

/**
 * Compenso calcolato. p: {modalita, tariffa, durata_min, durata_fatt_min, quantita}
 * oraria: tariffa * minuti fatturabili / 60; giornaliera: tariffa * quantita (default 1);
 * fisso: tariffa; nessuno: null. Nessuna conversione giornaliera -> oraria.
 */
function computeCompenso_(p) {
  var t = toNumber_(p.tariffa);
  if (t === null || isNaN(t) || p.modalita === 'nessuno' || !p.modalita) return null;
  if (p.modalita === 'oraria') {
    var m = isBlank_(p.durata_fatt_min) ? num_(p.durata_min) : num_(p.durata_fatt_min);
    return round2_(t * m / 60);
  }
  if (p.modalita === 'giornaliera') {
    var q = toNumber_(p.quantita);
    return round2_(t * ((q === null || isNaN(q)) ? 1 : q));
  }
  if (p.modalita === 'fisso') return round2_(t);
  return null;
}

// ---------- ID ----------

function makeId_(prefix, existing, rnd) {
  rnd = rnd || function () { return Math.random().toString(16).slice(2, 10); };
  for (var i = 0; i < 50; i++) {
    var id = prefix + '-' + (rnd() + '00000000').slice(0, 8).toUpperCase();
    if (!existing || !existing[id]) return id;
  }
  throw new AppError('ID', 'Impossibile generare un ID univoco');
}

// ---------- CSV ----------

/** Parser CSV (delimitatore ; , o tab rilevato; virgolette; BOM; CRLF). */
function parseCsv_(text) {
  text = String(text || '').replace(/^﻿/, '');
  var first = text.split(/\r?\n/)[0] || '';
  var counts = { ';': 0, ',': 0, '\t': 0 }, inQ = false, i, ch;
  for (i = 0; i < first.length; i++) {
    ch = first[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && counts[ch] !== undefined) counts[ch]++;
  }
  var delim = ';';
  if (counts[';'] >= counts[','] && counts[';'] >= counts['\t']) delim = ';';
  else if (counts[','] >= counts['\t']) delim = ',';
  else delim = '\t';
  if (!counts[';'] && !counts[','] && !counts['\t']) delim = ';';

  var rows = [], row = [], cur = '', q = false;
  for (i = 0; i < text.length; i++) {
    ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      rows.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  rows = rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  var headers = (rows.shift() || []).map(function (h) { return String(h).trim(); });
  return { headers: headers, rows: rows, delimiter: delim };
}

function csvCell_(v, isNum) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  var s = String(v);
  if (!isNum && /^[=+@]/.test(s) || (!isNum && /^-[^\d]/.test(s))) s = "'" + s; // anti formula-injection
  if (/[;"\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv_(headers, rows) {
  var out = [headers.map(function (h) { return csvCell_(h, true); }).join(';')];
  rows.forEach(function (r) { out.push(r.map(function (c) { return csvCell_(c, false); }).join(';')); });
  return '﻿' + out.join('\r\n') + '\r\n';
}

// ---------- viste calcolate (compensi, pagamenti, documenti) ----------

function indexBy_(arr, key) {
  var m = {};
  (arr || []).forEach(function (x) { m[x[key]] = x; });
  return m;
}

function groupBy_(arr, key) {
  var m = {};
  (arr || []).forEach(function (x) { (m[x[key]] = m[x[key]] || []).push(x); });
  return m;
}

/**
 * Contesto per i calcoli. data: {attivita, compensi, documenti, pagamenti, spese, opportunita, soggetti, servizi}
 */
function buildCtx_(data, settings) {
  var ctx = {
    settings: settings || {},
    attById: indexBy_(data.attivita, 'id'),
    oppById: indexBy_(data.opportunita, 'id'),
    sogById: indexBy_(data.soggetti, 'id'),
    srvById: indexBy_(data.servizi, 'id'),
    docsByC: groupBy_((data.documenti || []).filter(function (d) { return d.stato === 'emesso'; }), 'compenso_id'),
    allDocsByC: groupBy_(data.documenti, 'compenso_id'),
    payByC: groupBy_(data.pagamenti, 'compenso_id'),
    payByAnt: groupBy_((data.pagamenti || []).filter(function (p) { return p.anticipo_id; }), 'anticipo_id')
  };
  ctx.regimi = parseRegimi_(ctx.settings);
  ctx.defAccPct = isBlank_(ctx.settings.accantonamento_pct) ? 25 : num_(ctx.settings.accantonamento_pct);
  ctx.defRitPct = isBlank_(ctx.settings.ritenuta_pct) ? 20 : num_(ctx.settings.ritenuta_pct);
  return ctx;
}

function sumField_(arr, f) { return round2_((arr || []).reduce(function (a, x) { return a + num_(x[f]); }, 0)); }

/** Elenco dei trattamenti fiscali dalle impostazioni: [{nome, fattura:'si'|'no', accantonamento_pct, ritenuta_pct|null}] */
function parseRegimi_(settings) {
  var out = [];
  try {
    var a = JSON.parse((settings && settings.regimi_fiscali) || '[]');
    (Array.isArray(a) ? a : []).forEach(function (r) {
      if (!r || !String(r.nome || '').trim()) return;
      out.push({
        nome: String(r.nome).trim(), fattura: r.fattura === 'no' ? 'no' : 'si',
        accantonamento_pct: isBlank_(r.accantonamento_pct) ? 0 : num_(r.accantonamento_pct),
        ritenuta_pct: (r.ritenuta_pct === null || r.ritenuta_pct === undefined || r.ritenuta_pct === '') ? null : num_(r.ritenuta_pct)
      });
    });
  } catch (e) { /* elenco non valido: nessun regime */ }
  return out;
}

/** Trattamento fiscale predefinito: il primo dell'elenco (di serie «Fattura - regime forfettario»). */
function defaultRegime_(settings) { return parseRegimi_(settings)[0] || null; }

function regimeByName_(ctx, name) {
  var n = lower_(name);
  if (!n) return null;
  for (var i = 0; i < ctx.regimi.length; i++) if (lower_(ctx.regimi[i].nome) === n) return ctx.regimi[i];
  return null;
}

/**
 * Vista calcolata di un compenso.
 * stage (serbatoio): previsto → maturato → documentato → incassato.
 *  - previsto: prestazione solo pianificata;
 *  - maturato: prestazione svolta, non ancora fatturata (o senza fattura) e non incassata;
 *  - documentato: fattura emessa per l'intero importo, non ancora incassata;
 *  - incassato: pagato per intero.
 */
function compensoView_(c, ctx) {
  var imp = num_(c.importo_lordo);
  var inc = sumField_(ctx.payByC[c.id], 'importo');
  var doc = sumField_(ctx.docsByC[c.id], 'importo');
  var att = ctx.attById[c.attivita_id];
  var oppId = c.opportunita_id || (att && att.opportunita_id) || '';
  var opp = ctx.oppById[oppId];
  var reg = regimeByName_(ctx, c.trattamento_fiscale);
  var fattura = reg ? reg.fattura === 'si' : true; // regime sconosciuto (dati vecchi): si assume la fattura
  var accPct = !isBlank_(c.accantonamento_pct) ? num_(c.accantonamento_pct) : (reg ? reg.accantonamento_pct : ctx.defAccPct);
  var ritPct = !isBlank_(c.ritenuta_pct) ? num_(c.ritenuta_pct) : (reg && reg.ritenuta_pct !== null ? reg.ritenuta_pct : null);
  if (ritPct === 0) ritPct = null; // 0% = nessuna ritenuta
  var pays = ctx.payByC[c.id] || [];
  var last = pays.slice().sort(function (a, b) { return a.data < b.data ? 1 : -1; })[0];
  var maturato = c.stato_compenso === 'maturato';
  var paid = (imp <= 0 || inc + 0.004 >= imp);
  var docOk = imp > 0 && doc + 0.004 >= imp;
  var statoDoc = !maturato ? '' : (!fattura ? 'nessuna_fattura' : (docOk ? 'emesso' : (doc > 0 ? 'parziale' : 'da_emettere')));
  return {
    id: c.id,
    importo: imp,
    incassato: inc,
    residuo: round2_(Math.max(0, imp - inc)),
    eccedenza: round2_(Math.max(0, inc - imp)),
    stato_incasso: paid ? 'incassato' : (inc > 0 ? 'parziale' : 'da_incassare'),
    documentato: doc,
    da_documentare: (maturato && fattura) ? round2_(Math.max(0, imp - doc)) : 0,
    stato_documento: statoDoc,
    stage: !maturato ? 'previsto' : (paid ? 'incassato' : (fattura && docOk ? 'documentato' : 'maturato')),
    fattura: fattura ? 'si' : 'no',
    regime: reg ? reg.nome : (c.trattamento_fiscale || ''),
    cliente_id: att ? att.cliente_id : (opp ? opp.cliente_id : ''),
    servizio_id: att ? att.servizio_id : (opp ? opp.servizio_id : ''),
    opportunita_id: oppId,
    maturato: maturato,
    accantonamento_pct: accPct,
    accantonamento: round2_(imp * accPct / 100),
    ritenuta_pct: ritPct,
    ritenuta: ritPct !== null ? round2_(imp * ritPct / 100) : 0,
    ultimo_metodo: last ? last.metodo : '',
    ultimo_incasso: last ? last.data : ''
  };
}

/** Vista di un anticipo: quanto è stato assegnato ai compensi e quanto resta disponibile. */
function anticipoView_(a, ctx) {
  var imp = num_(a.importo), usato = sumField_(ctx.payByAnt[a.id], 'importo');
  return { id: a.id, importo: imp, usato: usato, residuo: round2_(Math.max(0, imp - usato)), fatturato: !isBlank_(a.fattura_data) };
}

/** Stato derivato mostrato nella scheda attività. */
function attivitaDerived_(a, compByAtt, ctx) {
  var c = compByAtt[a.id];
  if (!c) return { compenso_id: '', importo: null, stato_compenso: '', stage: '', stato_documento: '', stato_incasso: '', incassato: 0, residuo: 0, documentato: 0, metodo: '', data_incasso: '' };
  var v = compensoView_(c, ctx);
  return {
    compenso_id: c.id, importo: v.importo, stato_compenso: c.stato_compenso, stage: v.stage, stato_documento: v.stato_documento, stato_incasso: v.stato_incasso,
    incassato: v.incassato, residuo: v.residuo, documentato: v.documentato, metodo: v.ultimo_metodo, data_incasso: v.ultimo_incasso
  };
}

// ---------- aggregazioni / report ----------

function emptyAgg_() {
  return { n: 0, min_eff: 0, min_fatt: 0, min_fatturabili: 0, compenso: 0, documentato: 0, incassato: 0, residuo: 0, da_documentare: 0,
    spese_costo: 0, spese_addebitate: 0, spese_riconosciute: 0 };
}

function finishAgg_(g) {
  ['compenso', 'documentato', 'incassato', 'residuo', 'da_documentare', 'spese_costo', 'spese_addebitate', 'spese_riconosciute']
    .forEach(function (k) { g[k] = round2_(g[k]); });
  g.tariffa_eff = (g.min_eff > 0 && g.compenso > 0) ? round2_(g.compenso / (g.min_eff / 60)) : null;
  g.perc_fatturabile = g.min_eff > 0 ? Math.round(g.min_fatturabili / g.min_eff * 1000) / 10 : null;
  return g;
}

function matchF_(f, o) {
  if (f.cliente_id && o.cliente_id !== f.cliente_id) return false;
  if (f.committente_id && o.committente_id !== f.committente_id) return false;
  if (f.servizio_id && o.servizio_id !== f.servizio_id) return false;
  if (f.opportunita_id && o.opportunita_id !== f.opportunita_id) return false;
  if (f.categoria && lower_(o.categoria) !== lower_(f.categoria)) return false;
  return true;
}

function catOf_(srvId, fallback, ctx) {
  var s = ctx.srvById[srvId];
  return fallback || (s ? s.categoria : '') || '';
}

/** Elementi normalizzati (con dimensioni di filtro) per attività, compensi, spese. */
function facts_(data, ctx) {
  var compByAtt = {};
  (data.compensi || []).forEach(function (c) { if (c.attivita_id) compByAtt[c.attivita_id] = c; });
  var att = (data.attivita || []).map(function (a) {
    return { a: a, data: a.data, cliente_id: a.cliente_id || '', committente_id: a.committente_id || '', servizio_id: a.servizio_id || '',
      opportunita_id: a.opportunita_id || '', categoria: catOf_(a.servizio_id, a.categoria, ctx) };
  });
  var comp = (data.compensi || []).map(function (c) {
    var v = compensoView_(c, ctx);
    return { c: c, v: v, data: c.data_maturazione, cliente_id: v.cliente_id || '', committente_id: c.committente_id || '',
      servizio_id: v.servizio_id || '', opportunita_id: v.opportunita_id || '', categoria: catOf_(v.servizio_id, '', ctx) };
  });
  var spe = (data.spese || []).map(function (s) {
    var a = ctx.attById[s.attivita_id];
    var oppId = s.opportunita_id || (a && a.opportunita_id) || '';
    var o = ctx.oppById[oppId];
    var srv = (a && a.servizio_id) || (o && o.servizio_id) || '';
    return { s: s, data: s.data, cliente_id: (a && a.cliente_id) || (o && o.cliente_id) || '', committente_id: s.committente_id || '',
      servizio_id: srv, opportunita_id: oppId, categoria: catOf_(srv, '', ctx) };
  });
  return { att: att, comp: comp, spe: spe, compByAtt: compByAtt };
}

function bucketKey_(d, gran) {
  if (gran === 'mese') return d.slice(0, 7);
  if (gran === 'settimana') return weekStart_(d);
  return d;
}

function bucketList_(from, to, gran) {
  var out = [], d = from, guard = 0;
  while (d <= to && guard++ < 800) {
    var k = bucketKey_(d, gran);
    if (!out.length || out[out.length - 1] !== k) out.push(k);
    d = gran === 'mese' ? addDays_(monthEnd_(d), 1) : addDays_(d, gran === 'settimana' ? 7 : 1);
    if (gran === 'settimana') d = weekStart_(d);
  }
  return out;
}

function autoGran_(from, to) {
  var n = daysBetween_(from, to);
  return n <= 35 ? 'giorno' : (n <= 200 ? 'settimana' : 'mese');
}

/**
 * Report completo. f: {from,to,cliente_id,committente_id,servizio_id,opportunita_id,categoria}
 */
function buildReport_(data, settings, f, today, gran) {
  f = f || {};
  var ctx = buildCtx_(data, settings);
  var F = facts_(data, ctx);
  var att = F.att.filter(function (x) { return inRange_(x.data, f.from, f.to) && matchF_(f, x); });
  var comp = F.comp.filter(function (x) { return inRange_(x.data, f.from, f.to) && matchF_(f, x); });
  var spe = F.spe.filter(function (x) { return inRange_(x.data, f.from, f.to) && matchF_(f, x); });

  var tot = emptyAgg_();
  att.forEach(function (x) {
    tot.n++; tot.min_eff += num_(x.a.durata_min); tot.min_fatt += num_(x.a.durata_fatt_min);
    if (x.a.fatturabile === 'si') tot.min_fatturabili += num_(x.a.durata_min);
  });
  var previsti = 0, acc = 0, rit = 0;
  comp.forEach(function (x) {
    if (!x.v.maturato) { previsti += x.v.importo; return; }
    tot.compenso += x.v.importo; tot.documentato += Math.min(x.v.documentato, x.v.importo); tot.incassato += x.v.incassato;
    tot.residuo += x.v.residuo; tot.da_documentare += x.v.da_documentare; acc += x.v.accantonamento; rit += x.v.ritenuta;
  });
  var ant = 0;
  (data.anticipi || []).forEach(function (a) { if (!f.committente_id || a.committente_id === f.committente_id) ant += anticipoView_(a, ctx).residuo; });
  var tr = { n: 0, costo: 0, addebitato: 0, riconosciuto: 0 };
  spe.forEach(function (x) {
    tot.spese_costo += num_(x.s.costo_effettivo); tot.spese_addebitate += num_(x.s.importo_addebitato);
    tot.spese_riconosciute += num_(x.s.importo_riconosciuto);
    if (x.s.e_trasferta === 'si') {
      tr.n++; tr.costo += num_(x.s.costo_effettivo); tr.addebitato += num_(x.s.importo_addebitato); tr.riconosciuto += num_(x.s.importo_riconosciuto);
    }
  });
  finishAgg_(tot);
  tot.compensi_previsti = round2_(previsti);
  tot.anticipi_residuo = round2_(ant);
  tot.accantonamento = round2_(acc);
  tot.ritenuta_stimata = round2_(rit);
  tr.costo = round2_(tr.costo); tr.addebitato = round2_(tr.addebitato); tr.riconosciuto = round2_(tr.riconosciuto);
  tot.trasferte = tr;

  // incassi ricevuti nel periodo (per data pagamento), con gli stessi filtri sul compenso
  var compIds = {};
  F.comp.forEach(function (x) { if (matchF_(f, x)) compIds[x.c.id] = true; });
  var inc = 0;
  (data.pagamenti || []).forEach(function (p) { if (compIds[p.compenso_id] && inRange_(p.data, f.from, f.to)) inc += num_(p.importo); });
  tot.incassi_periodo = round2_(inc);

  // serie temporale
  var from = f.from || (att.length ? att.map(function (x) { return x.data; }).sort()[0] : today);
  var to = f.to || today;
  gran = gran || autoGran_(from, to);
  var serie = bucketList_(from, to, gran).map(function (k) {
    return { k: k, min_eff: 0, compenso: 0, documentato: 0, incassato: 0 };
  });
  var sIdx = {};
  serie.forEach(function (s) { sIdx[s.k] = s; });
  att.forEach(function (x) { var b = sIdx[bucketKey_(x.data, gran)]; if (b) b.min_eff += num_(x.a.durata_min); });
  comp.forEach(function (x) {
    if (!x.v.maturato) return;
    var b = sIdx[bucketKey_(x.data, gran)];
    if (b) { b.compenso += x.v.importo; b.documentato += Math.min(x.v.documentato, x.v.importo); b.incassato += x.v.incassato; }
  });
  serie.forEach(function (s) { s.compenso = round2_(s.compenso); s.documentato = round2_(s.documentato); s.incassato = round2_(s.incassato); });

  function group(dim, labelFn) {
    var m = {};
    function g(id) { var k = id || ''; return m[k] || (m[k] = Object.assign({ id: k, nome: labelFn(k) }, emptyAgg_())); }
    att.forEach(function (x) { var r = g(x[dim]); r.n++; r.min_eff += num_(x.a.durata_min); r.min_fatt += num_(x.a.durata_fatt_min); if (x.a.fatturabile === 'si') r.min_fatturabili += num_(x.a.durata_min); });
    comp.forEach(function (x) {
      if (!x.v.maturato) return;
      var r = g(x[dim]); r.compenso += x.v.importo; r.documentato += Math.min(x.v.documentato, x.v.importo); r.incassato += x.v.incassato;
      r.residuo += x.v.residuo; r.da_documentare += x.v.da_documentare;
    });
    spe.forEach(function (x) {
      var r = g(x[dim]); r.spese_costo += num_(x.s.costo_effettivo); r.spese_addebitate += num_(x.s.importo_addebitato); r.spese_riconosciute += num_(x.s.importo_riconosciuto);
    });
    return Object.keys(m).map(function (k) { return finishAgg_(m[k]); })
      .sort(function (a, b) { return (b.compenso - a.compenso) || (b.min_eff - a.min_eff); });
  }
  var sog = function (id) { return id ? ((ctx.sogById[id] || {}).nome || id) : '(nessuno)'; };
  return {
    periodo: { from: f.from || '', to: f.to || '' },
    gran: gran,
    totali: tot,
    serie: serie,
    per_cliente: group('cliente_id', sog),
    per_committente: group('committente_id', sog),
    per_servizio: group('servizio_id', function (id) { return id ? ((ctx.srvById[id] || {}).nome || id) : '(nessuno)'; }),
    per_opportunita: group('opportunita_id', function (id) { return id ? ((ctx.oppById[id] || {}).nome || id) : '(nessuna)'; })
  };
}

/** Minuti lavorati in un intervallo (con filtri entità), usato per oggi/settimana/mese. */
function minutesIn_(data, settings, f, from, to) {
  var ctx = buildCtx_(data, settings);
  var F = facts_(data, ctx), t = 0;
  F.att.forEach(function (x) { if (inRange_(x.data, from, to) && matchF_(f, x)) t += num_(x.a.durata_min); });
  return t;
}

/** Riepilogo di una opportunità. */
function opportunitaSummary_(opp, data, settings) {
  var ctx = buildCtx_(data, settings);
  var F = facts_(data, ctx);
  var att = F.att.filter(function (x) { return x.opportunita_id === opp.id; });
  var comp = F.comp.filter(function (x) { return x.opportunita_id === opp.id; });
  var spe = F.spe.filter(function (x) { return x.opportunita_id === opp.id; });
  var r = { n_attivita: att.length, min_eff: 0, min_fatt: 0, spese_costo: 0, spese_addebitate: 0, spese_riconosciute: 0,
    compenso_maturato: 0, compenso_previsto: 0, incassato: 0 };
  att.forEach(function (x) { r.min_eff += num_(x.a.durata_min); r.min_fatt += num_(x.a.durata_fatt_min); });
  spe.forEach(function (x) { r.spese_costo += num_(x.s.costo_effettivo); r.spese_addebitate += num_(x.s.importo_addebitato); r.spese_riconosciute += num_(x.s.importo_riconosciuto); });
  comp.forEach(function (x) { if (x.v.maturato) { r.compenso_maturato += x.v.importo; r.incassato += x.v.incassato; } else r.compenso_previsto += x.v.importo; });
  ['spese_costo', 'spese_addebitate', 'spese_riconosciute', 'compenso_maturato', 'compenso_previsto', 'incassato'].forEach(function (k) { r[k] = round2_(r[k]); });
  r.tariffa_eff = (r.min_eff > 0 && r.compenso_maturato > 0) ? round2_(r.compenso_maturato / (r.min_eff / 60)) : null;
  return r;
}

// ---------- timer ----------

function timerElapsedMs_(t, nowMs) {
  var base = num_(t.accumulato_ms);
  if (t.stato === 'in_corso' && t.ultimo_avvio_iso) base += Math.max(0, nowMs - Date.parse(t.ultimo_avvio_iso));
  return base;
}
